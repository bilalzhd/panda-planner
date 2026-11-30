#!/usr/bin/env node
/**
 * Applies pending Prisma migrations during a deploy (replaces `prisma db push --accept-data-loss`,
 * which silently drops columns/tables that are not in the schema).
 *
 * Why not plain `prisma migrate deploy`? Production was created with `db push`, so it has the tables
 * but no _prisma_migrations history, and migrate deploy would try to re-run 0001_init and fail.
 * This script handles that one-time case by marking the migrations that `db push` already applied
 * (everything up to BASELINE_LAST) as applied, then runs migrate deploy for the rest. Later runs
 * skip straight to migrate deploy.
 *
 * Env:
 *   DATABASE_URL            used by the app and, unless overridden below, by migrations
 *   DIRECT_URL / MIGRATE_DATABASE_URL   optional non-pooled URL for migrations. Poolers (pgbouncer,
 *                           Supabase, Neon "-pooler" hosts) do not handle the advisory lock migrate
 *                           takes: a lock can be left behind and block every later deploy. For Neon the
 *                           direct host is derived automatically (same URL without "-pooler").
 *   SKIP_MIGRATE=1          skip entirely (emergency escape hatch)
 *   MIGRATE_LOCK_WAIT_MS    pause between retries when the lock is busy (default 20000)
 */
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

// Last migration that existed when production was still deployed with `db push`.
const BASELINE_LAST = '20261001120000_add_seo_tracking'

if (process.env.SKIP_MIGRATE === '1') {
  console.log('[migrate] SKIP_MIGRATE=1, skipping')
  process.exit(0)
}

// Neon: "ep-xxx-pooler.region.aws.neon.tech" is the pooled host, the same name without "-pooler" is direct.
function directUrlFor(raw) {
  try {
    const u = new URL(raw)
    if (/^ep-[^.]+-pooler\./.test(u.hostname)) {
      u.hostname = u.hostname.replace('-pooler.', '.')
      u.searchParams.delete('pgbouncer')
      return u.toString()
    }
  } catch {}
  return raw
}

const configured = process.env.DIRECT_URL || process.env.MIGRATE_DATABASE_URL || process.env.DATABASE_URL
if (!configured) {
  console.error('[migrate] DATABASE_URL is not set')
  process.exit(1)
}
const explicitDirect = !!(process.env.DIRECT_URL || process.env.MIGRATE_DATABASE_URL)
const url = explicitDirect ? configured : directUrlFor(configured)
if (url !== configured) console.log('[migrate] pooled database URL detected: using the direct host for migrations')
const env = { ...process.env, DATABASE_URL: url }
const stillPooled = /pgbouncer=true|:6543\b|-pooler\./.test(url)
if (stillPooled) env.PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK = '1'

function prisma(args, opts = {}) {
  const r = spawnSync('npx', ['prisma', ...args], { env, stdio: opts.capture ? 'pipe' : 'inherit', encoding: 'utf8' })
  return r
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// `migrate deploy`, retried when another process (or a stale connection) holds the migration lock.
// After the retries the lock is skipped once instead of blocking every deploy: migrations are written
// to be idempotent, and a stuck lock is a worse failure than the small race it protects against.
async function deployWithRetry() {
  const wait = Number(process.env.MIGRATE_LOCK_WAIT_MS || 20000)
  const isLockTimeout = (r) => /advisory lock|P1002/i.test((r.stdout || '') + (r.stderr || ''))
  const run = (extra = {}) => {
    const r = spawnSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...env, ...extra }, encoding: 'utf8' })
    process.stdout.write(r.stdout || '')
    process.stderr.write(r.stderr || '')
    return r
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = run()
    if (r.status === 0) return
    if (!isLockTimeout(r)) return fail(r)
    console.warn(`[migrate] migration lock is busy (attempt ${attempt}/3)${attempt < 3 ? `, retrying in ${Math.round(wait / 1000)}s` : ''}`)
    if (attempt < 3) await sleep(wait)
  }
  console.warn('[migrate] WARNING: lock still busy after 3 attempts; running once without the lock')
  const last = run({ PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK: '1' })
  if (last.status !== 0) return fail(last)
}

function fail(r) {
  console.error('[migrate] migrate deploy failed; the build is stopped so the previous deploy stays live')
  process.exit(r.status || 1)
}

async function tableExists(client, name) {
  const rows = await client.$queryRawUnsafe(`SELECT to_regclass('public."${name}"') IS NOT NULL AS ok`)
  return !!rows[0]?.ok
}

async function main() {
  const { PrismaClient } = require('@prisma/client')
  const client = new PrismaClient({ datasources: { db: { url } } })
  let hasHistory, hasSchema
  try {
    hasHistory = await tableExists(client, '_prisma_migrations')
    hasSchema = await tableExists(client, 'User')
  } finally {
    await client.$disconnect()
  }

  if (hasSchema && !hasHistory) {
    const dir = path.join(__dirname, '..', 'prisma', 'migrations')
    const all = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
    const baseline = all.filter((n) => n <= BASELINE_LAST)
    if (!baseline.includes(BASELINE_LAST)) {
      console.error(`[migrate] baseline migration ${BASELINE_LAST} not found`)
      process.exit(1)
    }
    console.log(`[migrate] database was created with db push: baselining ${baseline.length} existing migrations`)
    for (const name of baseline) {
      const r = prisma(['migrate', 'resolve', '--applied', name])
      if (r.status !== 0) { console.error(`[migrate] could not baseline ${name}`); process.exit(r.status || 1) }
    }
  }

  await deployWithRetry()

  // Warn (never fail) if schema.prisma has changes that no migration covers.
  const drift = prisma(['migrate', 'diff', '--from-url', url, '--to-schema-datamodel', 'prisma/schema.prisma', '--script'], { capture: true })
  const script = (drift.stdout || '').trim()
  if (drift.status === 0 && script && !/^-- This is an empty migration\.?$/.test(script)) {
    console.warn('[migrate] WARNING: schema.prisma differs from the database. Add a migration (npx prisma migrate dev --name ...):\n' + script)
  }
}

main().catch((e) => { console.error('[migrate] failed:', e); process.exit(1) })
