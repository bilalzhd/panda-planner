import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireUser } from '@/lib/tenant'
import { hashPin } from '@/lib/crypto'
import { checkPin, pinFailureResponse } from '@/lib/pin-guard'
import { validateNewPin, validatePinInput } from '@/lib/pin-policy'

export const dynamic = 'force-dynamic'

export async function GET() {
  const { user } = await requireUser()
  return Response.json({ hasPin: !!user.credentialsPinHash })
}

export async function POST(req: NextRequest) {
  const { user } = await requireUser()
  const body = await req.json().catch(() => ({})) as { currentPin?: string; newPin?: string }
  const newPin = typeof body?.newPin === 'string' ? body.newPin.trim() : ''
  const currentPin = typeof body?.currentPin === 'string' ? body.currentPin.trim() : ''

  const weak = validateNewPin(newPin)
  if (weak) return Response.json({ error: weak }, { status: 400 })

  if (user.credentialsPinHash) {
    // Changing an existing PIN requires the current one, with the same brute-force lockout as reveal.
    if (!currentPin) return Response.json({ error: 'Current PIN required' }, { status: 400 })
    if (!validatePinInput(currentPin)) return Response.json({ error: 'Invalid current PIN' }, { status: 401 })
    const result = await checkPin(prisma, user.id, currentPin, user.credentialsPinHash)
    const failure = pinFailureResponse(result, 'Invalid current PIN')
    if (failure) return failure
  }

  const hash = hashPin(newPin)
  await prisma.user.update({
    where: { id: user.id },
    data: {
      credentialsPinHash: hash,
      credentialsPinAttempts: 0,
      credentialsPinAttemptAt: null,
      credentialsPinLockouts: 0,
      credentialsPinLockedUntil: null,
    },
  })
  return Response.json({ ok: true })
}
