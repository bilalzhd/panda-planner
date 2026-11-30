import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireUser, projectWhereForUser, projectScopeForUser } from '@/lib/tenant'
import { decryptSecret, hashPin } from '@/lib/crypto'
import { checkPin, pinFailureResponse } from '@/lib/pin-guard'
import { validateNewPin, validatePinInput } from '@/lib/pin-policy'

export const dynamic = 'force-dynamic'

// Secrets must never be cached by the browser, a CDN or a proxy.
const NO_STORE = { 'Cache-Control': 'no-store' }

// Body: { pin: string, projectId?: string }. With a projectId only that project's secrets are
// decrypted and returned; without it, every project the user can edit (the "reveal all" view).
export async function POST(req: NextRequest) {
  const { user, workspaceId } = await requireUser()
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400, headers: NO_STORE })
  }
  const body = await req.json().catch(() => ({})) as { pin?: unknown; projectId?: unknown }
  const pin = body.pin
  const projectId = typeof body.projectId === 'string' && body.projectId ? body.projectId : undefined
  if (!validatePinInput(pin)) {
    return Response.json({ error: 'PIN required (min 4 chars)' }, { status: 400, headers: NO_STORE })
  }

  if (!user.credentialsPinHash) {
    // First use: the PIN being entered becomes the user's PIN, so it has to meet the new-PIN rules.
    const weak = validateNewPin(pin)
    if (weak) return Response.json({ error: weak }, { status: 400, headers: NO_STORE })
    await prisma.user.update({ where: { id: user.id }, data: { credentialsPinHash: hashPin(pin) } })
  } else {
    const result = await checkPin(prisma, user.id, pin, user.credentialsPinHash)
    if (result.status === 'locked') console.warn(`[credentials] PIN locked for user ${user.id}`)
    const failure = pinFailureResponse(result)
    if (failure) return failure
  }

  const projectWhere = await projectWhereForUser(user.id)
  const scope = await projectScopeForUser(user.id)
  const projects = await prisma.project.findMany({
    where: projectId ? { AND: [projectWhere, { id: projectId }] } : projectWhere,
    include: { credentials: true },
    orderBy: { createdAt: 'desc' },
  })
  const editableProjects = scope.isSuperAdmin
    ? new Set(projects.map((p) => p.id))
    : new Set(Object.entries(scope.accessMap).filter(([, level]) => level === 'EDIT').map(([id]) => id))
  const filtered = projects.filter((p) => editableProjects.has(p.id))

  const result = filtered.map((p) => ({
    projectId: p.id,
    projectName: p.name,
    credentials: p.credentials.map((c) => ({ id: c.id, label: c.label, username: c.username, password: safeDecrypt(c.secretEnc) })),
  }))

  return Response.json({ projects: result }, { headers: NO_STORE })
}

function safeDecrypt(payload: string) {
  try { return decryptSecret(payload) } catch { return '' }
}
