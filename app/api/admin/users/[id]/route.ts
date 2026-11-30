import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireUser, getUserCapability } from '@/lib/tenant'

type AccessInput = { projectId: string; accessLevel: 'READ' | 'EDIT' }
type WorkspaceRoleInput = 'MEMBER' | 'ADMIN'

function normalizeEmail(email: string) {
  return email.trim().toLowerCase()
}

export async function PATCH(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { user, workspaceId } = await requireUser()
  const capability = await getUserCapability(user.id, workspaceId)
  if (!capability.canEditUsers) {
    return Response.json({ error: 'Forbidden' }, { status: 403 })
  }
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const target = await prisma.user.findUnique({ where: { id: params.id }, include: { permissions: true } })
  if (!target) return Response.json({ error: 'Not found' }, { status: 404 })
  const membership = await prisma.membership.findFirst({
    where: { teamId: workspaceId, userId: target.id },
    include: { team: { select: { ownerId: true } } },
  })
  if (!membership) {
    return Response.json({ error: 'Not found' }, { status: 404 })
  }
  const targetIsOwner = membership.team?.ownerId === target.id
  const targetIsWorkspaceAdmin = targetIsOwner || membership.role === 'ADMIN'
  if (targetIsOwner && !capability.isSuperAdmin) {
    return Response.json({ error: 'Cannot modify workspace owner' }, { status: 403 })
  }
  const body = await req.json().catch(() => ({}))
  const workspaceRole: WorkspaceRoleInput = body?.workspaceRole === 'ADMIN' ? 'ADMIN' : 'MEMBER'
  if (targetIsWorkspaceAdmin && !capability.isWorkspaceAdmin && !targetIsOwner) {
    return Response.json({ error: 'Only workspace admins can modify other admins' }, { status: 403 })
  }
  if (workspaceRole === 'ADMIN' && !capability.isWorkspaceAdmin) {
    return Response.json({ error: 'Only workspace admins can assign admin access' }, { status: 403 })
  }
  const updates: any = {}
  if (typeof body?.name === 'string') updates.name = body.name.trim() || null
  if (typeof body?.email === 'string' && body.email.trim()) {
    const email = normalizeEmail(body.email)
    if (email !== target.email) {
      const exists = await prisma.user.findUnique({ where: { email } })
      if (exists && exists.id !== target.id) return Response.json({ error: 'Email already exists' }, { status: 409 })
      updates.email = email
    }
  }
  if (Object.keys(updates).length) {
    await prisma.user.update({ where: { id: target.id }, data: updates })
  }
  const accesses = Array.isArray(body?.projectAccesses) ? (body.projectAccesses as AccessInput[]) : []
  await prisma.projectAccess.deleteMany({
    where: { userId: target.id, project: { teamId: workspaceId } },
  })
  if (targetIsOwner) {
    // owners have implicit edit access to all projects
  } else {
    await prisma.membership.update({
      where: { teamId_userId: { teamId: workspaceId, userId: target.id } },
      data: { role: workspaceRole },
    })
  }
  if (!targetIsOwner && workspaceRole !== 'ADMIN' && accesses.length) {
    const allowedProjects = await prisma.project.findMany({
      where: { teamId: workspaceId },
      select: { id: true },
    })
    const allowed = new Set(allowedProjects.map((p) => p.id))
    await prisma.projectAccess.createMany({
      data: accesses
        .filter(
          (a) =>
            typeof a?.projectId === 'string' &&
            allowed.has(a.projectId) &&
            (a.accessLevel === 'READ' || a.accessLevel === 'EDIT'),
        )
        .map((a) => ({ projectId: a.projectId, userId: target.id, accessLevel: a.accessLevel })),
    })
  }
  const permissionsInput = body?.permissions
  if (permissionsInput) {
    await prisma.userPermission.upsert({
      where: { userId: target.id },
      create: {
        userId: target.id,
        canAccessUsers: !!permissionsInput?.canAccessUsers,
        canCreateUsers: !!permissionsInput?.canCreateUsers,
        canEditUsers: !!permissionsInput?.canEditUsers,
        canDeleteUsers: !!permissionsInput?.canDeleteUsers,
      },
      update: {
        canAccessUsers: !!permissionsInput?.canAccessUsers,
        canCreateUsers: !!permissionsInput?.canCreateUsers,
        canEditUsers: !!permissionsInput?.canEditUsers,
        canDeleteUsers: !!permissionsInput?.canDeleteUsers,
      },
    })
  }
  return Response.json({ ok: true })
}

export async function DELETE(_req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { user, workspaceId } = await requireUser()
  const capability = await getUserCapability(user.id, workspaceId)
  if (!capability.canDeleteUsers) {
    return Response.json({ error: 'Forbidden' }, { status: 403 })
  }
  if (user.id === params.id) return Response.json({ error: 'Cannot delete your own account' }, { status: 400 })
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const target = await prisma.user.findUnique({ where: { id: params.id } })
  if (!target) return Response.json({ error: 'Not found' }, { status: 404 })
  const membership = await prisma.membership.findFirst({
    where: { teamId: workspaceId, userId: target.id },
    include: { team: { select: { ownerId: true } } },
  })
  if (!membership) {
    return Response.json({ error: 'Not found' }, { status: 404 })
  }
  const targetIsOwner = membership.team?.ownerId === target.id
  if (targetIsOwner) {
    return Response.json({ error: 'Cannot delete workspace owner' }, { status: 403 })
  }
  if (membership.role === 'ADMIN' && !capability.isWorkspaceAdmin) {
    return Response.json({ error: 'Only workspace admins can delete other admins' }, { status: 403 })
  }
  await prisma.projectAccess.deleteMany({ where: { userId: target.id, project: { teamId: workspaceId } } })
  await prisma.userPermission.deleteMany({ where: { userId: target.id } })
  await prisma.user.delete({ where: { id: target.id } })
  return new Response(null, { status: 204 })
}
