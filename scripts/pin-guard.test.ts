/**
 * Tests lib/pin-guard.ts and lib/pin-policy.ts. Needs a scratch Postgres (wipes the User table):
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5544/panda npx tsx scripts/pin-guard.test.ts
 */
import { PrismaClient } from '@prisma/client'
import { checkPin, pinFailureResponse, lockDurationMs, MAX_ATTEMPTS, BASE_LOCK_MS, MAX_LOCK_MS, ATTEMPT_WINDOW_MS } from '../lib/pin-guard'
import { validateNewPin, validatePinInput } from '../lib/pin-policy'
import { hashPin, verifyPin } from '../lib/crypto'

if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || '')) throw new Error('Refusing to run against a non-local database')
const prisma = new PrismaClient()

let failed = 0
const t = (name: string, ok: boolean, detail?: unknown) => {
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail))
  if (!ok) failed++
}

const GOOD = 'correct-horse'
const HASH = hashPin(GOOD)
const MIN = 60 * 1000

function spy() {
  const s = { calls: 0, verify: (pin: string, stored: string) => { s.calls++; return verifyPin(pin, stored) } }
  return s
}
async function newUser(label: string) {
  return prisma.user.create({ data: { email: `${label}-${Math.random().toString(36).slice(2)}@t.dev`, credentialsPinHash: HASH } })
}
const row = (id: string) => prisma.user.findUniqueOrThrow({ where: { id }, select: { credentialsPinAttempts: true, credentialsPinLockouts: true, credentialsPinLockedUntil: true } })

async function main() {
  // ---- policy ----
  t('policy: 6+ chars accepted', validateNewPin('k7#mPq') === null)
  t('policy: too short', validateNewPin('ab12') !== null)
  t('policy: repeated char', validateNewPin('aaaaaa') !== null)
  t('policy: ascending sequence', validateNewPin('123456') !== null && validateNewPin('abcdef') !== null)
  t('policy: descending sequence', validateNewPin('987654') !== null)
  t('policy: common password', validateNewPin('Password') !== null)
  t('policy: too long', validateNewPin('x7'.repeat(70)) !== null)
  t('policy: ordinary mixed PIN ok', validateNewPin('482915') === null && validateNewPin('my-vault-2026') === null)
  t('input: 4 chars ok for checking old PINs', validatePinInput('1234') === true)
  t('input: 3 chars / non-string / huge rejected', !validatePinInput('123') && !validatePinInput(1234) && !validatePinInput('x'.repeat(200)))
  t('lock duration doubles then caps at 24h', lockDurationMs(0) === BASE_LOCK_MS && lockDurationMs(1) === 2 * BASE_LOCK_MS && lockDurationMs(2) === 4 * BASE_LOCK_MS && lockDurationMs(20) === MAX_LOCK_MS)

  // ---- correct PIN ----
  let u = await newUser('ok')
  let r = await checkPin(prisma, u.id, GOOD, HASH)
  t('correct PIN -> ok', r.status === 'ok', r)

  // ---- 4 wrong then right resets ----
  u = await newUser('reset')
  const rem: number[] = []
  for (let i = 0; i < MAX_ATTEMPTS - 1; i++) { const x: any = await checkPin(prisma, u.id, 'wrong-pin', HASH); rem.push(x.remaining) }
  t('wrong attempts count down 4,3,2,1', JSON.stringify(rem) === '[4,3,2,1]', rem)
  r = await checkPin(prisma, u.id, GOOD, HASH)
  t('right PIN after 4 wrong -> ok', r.status === 'ok', r)
  t('success resets the counters', JSON.stringify(await row(u.id)) === JSON.stringify({ credentialsPinAttempts: 0, credentialsPinLockouts: 0, credentialsPinLockedUntil: null }), await row(u.id))

  // ---- lockout at the 5th wrong, locked even for the right PIN, verify not even called ----
  u = await newUser('lock')
  const t0 = new Date()
  for (let i = 0; i < MAX_ATTEMPTS - 1; i++) await checkPin(prisma, u.id, 'wrong-pin', HASH, { now: t0 })
  r = await checkPin(prisma, u.id, 'wrong-pin', HASH, { now: t0 })
  t('5th wrong attempt -> locked 15 min', r.status === 'locked' && Math.abs(r.retryAfterSec - 900) <= 1, r)
  const s1 = spy()
  r = await checkPin(prisma, u.id, GOOD, HASH, { now: new Date(t0.getTime() + 5 * MIN), verify: s1.verify })
  t('while locked even the RIGHT PIN is refused, unverified', r.status === 'locked' && s1.calls === 0, { r, calls: s1.calls })
  const resp = pinFailureResponse(r)!
  t('429 with Retry-After while locked', resp.status === 429 && Number(resp.headers.get('Retry-After')) > 0, resp.status)
  t('401 body says attempts left', (await pinFailureResponse({ status: 'wrong', remaining: 2 })!.json()).remaining === 2)
  t('ok result gives no failure response', pinFailureResponse({ status: 'ok' }) === null)

  // ---- lock expires; second lockout is twice as long ----
  const t1 = new Date(t0.getTime() + 16 * MIN)
  r = await checkPin(prisma, u.id, GOOD, HASH, { now: t1 })
  t('after the lock expires the right PIN works', r.status === 'ok', r)
  u = await newUser('escalate')
  let now = new Date()
  const durations: number[] = []
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < MAX_ATTEMPTS; i++) { const x = await checkPin(prisma, u.id, 'wrong-pin', HASH, { now }); if (x.status === 'locked') durations.push(Math.round(x.retryAfterSec / 60)) }
    now = new Date(now.getTime() + 25 * 3600 * 1000) // wait out any lock
  }
  t('lock escalates 15 -> 30 -> 60 minutes', JSON.stringify(durations) === '[15,30,60]', durations)

  // ---- failures decay after a quiet period ----
  u = await newUser('decay')
  const d0 = new Date()
  for (let i = 0; i < 3; i++) await checkPin(prisma, u.id, 'wrong-pin', HASH, { now: d0 })
  const later: any = await checkPin(prisma, u.id, 'wrong-pin', HASH, { now: new Date(d0.getTime() + ATTEMPT_WINDOW_MS + MIN) })
  t('old failures stop counting after the window', later.status === 'wrong' && later.remaining === MAX_ATTEMPTS - 1, later)

  // ---- parallel flood ----
  u = await newUser('flood')
  const s2 = spy()
  const guesses = Array.from({ length: 80 }, (_, i) => (i === 40 ? GOOD : `guess-${i}`))
  const results = await Promise.all(guesses.map((g) => checkPin(prisma, u.id, g, HASH, { verify: s2.verify })))
  const locked = results.filter((x) => x.status === 'locked').length
  const final = await row(u.id)
  t(`80 parallel guesses -> at most ${MAX_ATTEMPTS} are ever verified`, s2.calls <= MAX_ATTEMPTS, { verified: s2.calls })
  t('flood: the rest are rejected as locked', locked >= 80 - MAX_ATTEMPTS - 1, { locked })
  t('flood: registers exactly one lockout, or none if the right PIN got in first', final.credentialsPinLockouts <= 1, final)
  console.log(`  info: verified=${s2.calls}, locked=${locked}, ok=${results.filter((x) => x.status === 'ok').length}, wrong=${results.filter((x) => x.status === 'wrong').length}`)

  // pure flood of wrong guesses: nothing may succeed and exactly one lockout results
  u = await newUser('flood2')
  const s3 = spy()
  const res2 = await Promise.all(Array.from({ length: 80 }, (_, i) => checkPin(prisma, u.id, `bad-${i}`, HASH, { verify: s3.verify })))
  const f2 = await row(u.id)
  t('wrong-only flood: verified <= 5, no ok, exactly 1 lockout', s3.calls <= MAX_ATTEMPTS && !res2.some((x) => x.status === 'ok') && f2.credentialsPinLockouts === 1, { calls: s3.calls, f2 })

  await prisma.user.deleteMany({ where: { email: { contains: '@t.dev' } } })
  await prisma.$disconnect()
  console.log(failed ? `\n${failed} FAILED` : '\nall checks pass')
  process.exit(failed ? 1 : 0)
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1) })
