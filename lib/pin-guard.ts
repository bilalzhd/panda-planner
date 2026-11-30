import type { PrismaClient } from '@prisma/client'
import { verifyPin } from '@/lib/crypto'

/**
 * Brute-force protection for the credentials PIN.
 *
 * - At most MAX_ATTEMPTS checks per window; the next wrong one locks the account for a while.
 * - Every lockout in a row doubles the lock time (15 min, 30 min, 1 h ... capped at 24 h); a correct
 *   PIN resets everything. That keeps even an old 4-digit PIN out of reach of a patient attacker.
 * - State lives in the database (serverless instances share no memory), and the attempt is counted
 *   with an atomic increment BEFORE the PIN is verified. A burst of parallel guesses therefore
 *   cannot get more than MAX_ATTEMPTS real checks: everything past the limit is rejected unverified.
 */
export const MAX_ATTEMPTS = 5
export const ATTEMPT_WINDOW_MS = 30 * 60 * 1000
export const BASE_LOCK_MS = 15 * 60 * 1000
export const MAX_LOCK_MS = 24 * 60 * 60 * 1000

export type PinCheck =
  | { status: 'ok' }
  | { status: 'wrong'; remaining: number }
  | { status: 'locked'; retryAfterSec: number }

type Deps = { verify?: (pin: string, stored: string) => boolean; now?: Date }

export function lockDurationMs(priorLockouts: number) {
  return Math.min(BASE_LOCK_MS * 2 ** Math.max(0, priorLockouts), MAX_LOCK_MS)
}

export function lockedMessage(retryAfterSec: number) {
  const mins = Math.max(1, Math.ceil(retryAfterSec / 60))
  const human = mins >= 120 ? `${Math.ceil(mins / 60)} hours` : mins >= 60 ? '1 hour' : `${mins} minute${mins === 1 ? '' : 's'}`
  return `Too many incorrect PIN attempts. Try again in about ${human}.`
}

export async function checkPin(
  prisma: PrismaClient,
  userId: string,
  pin: string,
  storedHash: string,
  deps: Deps = {},
): Promise<PinCheck> {
  const now = deps.now ?? new Date()
  const verify = deps.verify ?? verifyPin

  const state = await prisma.user.findUnique({
    where: { id: userId },
    select: { credentialsPinLockedUntil: true, credentialsPinLockouts: true },
  })
  const lockedUntil = state?.credentialsPinLockedUntil
  if (lockedUntil && lockedUntil > now) {
    return { status: 'locked', retryAfterSec: Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000) }
  }

  // Old failures stop counting after a quiet period.
  await prisma.user.updateMany({
    where: { id: userId, credentialsPinAttemptAt: { lt: new Date(now.getTime() - ATTEMPT_WINDOW_MS) } },
    data: { credentialsPinAttempts: 0 },
  })

  // Count this attempt first (atomic), then decide.
  const counted = await prisma.user.update({
    where: { id: userId },
    data: { credentialsPinAttempts: { increment: 1 }, credentialsPinAttemptAt: now },
    select: { credentialsPinAttempts: true, credentialsPinLockedUntil: true },
  })
  const attempt = counted.credentialsPinAttempts
  // A parallel request may have locked the account between our first read and this increment
  // (locking and resetting the counter is one atomic update), so look at the lock again.
  if (counted.credentialsPinLockedUntil && counted.credentialsPinLockedUntil > now) {
    return { status: 'locked', retryAfterSec: Math.ceil((counted.credentialsPinLockedUntil.getTime() - now.getTime()) / 1000) }
  }

  const lock = async (): Promise<PinCheck> => {
    const ms = lockDurationMs(state?.credentialsPinLockouts ?? 0)
    // Conditional, so concurrent requests that all hit the limit register a single lockout.
    await prisma.user.updateMany({
      where: { id: userId, OR: [{ credentialsPinLockedUntil: null }, { credentialsPinLockedUntil: { lte: now } }] },
      data: {
        credentialsPinLockedUntil: new Date(now.getTime() + ms),
        credentialsPinLockouts: { increment: 1 },
        credentialsPinAttempts: 0,
      },
    })
    return { status: 'locked', retryAfterSec: Math.ceil(ms / 1000) }
  }

  if (attempt > MAX_ATTEMPTS) return lock() // over the limit: never even verified

  if (verify(pin, storedHash)) {
    await resetPinAttempts(prisma, userId)
    return { status: 'ok' }
  }
  if (attempt >= MAX_ATTEMPTS) return lock()
  return { status: 'wrong', remaining: MAX_ATTEMPTS - attempt }
}

export function resetPinAttempts(prisma: PrismaClient, userId: string) {
  return prisma.user.update({
    where: { id: userId },
    data: { credentialsPinAttempts: 0, credentialsPinAttemptAt: null, credentialsPinLockouts: 0, credentialsPinLockedUntil: null },
  })
}

/** HTTP response for a failed check, or null when the PIN was correct. */
export function pinFailureResponse(result: PinCheck, wrongMessage = 'Invalid PIN'): Response | null {
  if (result.status === 'ok') return null
  if (result.status === 'locked') {
    return Response.json(
      { error: lockedMessage(result.retryAfterSec), retryAfterSec: result.retryAfterSec },
      { status: 429, headers: { 'Retry-After': String(result.retryAfterSec), 'Cache-Control': 'no-store' } },
    )
  }
  const left = result.remaining
  return Response.json(
    { error: `${wrongMessage}. ${left} attempt${left === 1 ? '' : 's'} left before a temporary lock.`, remaining: left },
    { status: 401, headers: { 'Cache-Control': 'no-store' } },
  )
}
