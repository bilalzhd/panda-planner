import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireUser, projectWhereForUser, ensureProjectPermission } from '@/lib/tenant'
import { credentialSchema } from '@/lib/validators'
import { encryptSecret } from '@/lib/crypto'

// List credentials for a project (masked)
export async function GET(_req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { user, workspaceId } = await requireUser()
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const projectWhere = await projectWhereForUser(user.id, { includeArchived: true })
  const project = await prisma.project.findFirst({ where: { id: params.id, AND: [projectWhere] } })
  if (!project) return Response.json({ error: 'Not found' }, { status: 404 })
  const canEdit = await ensureProjectPermission(user, project.id, 'EDIT')
  if (!canEdit) return Response.json({ error: 'Read-only access' }, { status: 403 })

  const creds = await prisma.credential.findMany({ where: { projectId: project.id }, orderBy: { createdAt: 'desc' } })
  return Response.json(creds.map(c => ({ id: c.id, label: c.label, username: c.username, masked: true })))
}

// Create a credential for a project
export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const { user, workspaceId } = await requireUser()
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const projectWhere = await projectWhereForUser(user.id, { includeArchived: true })
  const project = await prisma.project.findFirst({ where: { id: params.id, AND: [projectWhere] } })
  if (!project) return Response.json({ error: 'Not found' }, { status: 404 })
  const canEdit = await ensureProjectPermission(user, project.id, 'EDIT')
  if (!canEdit) return Response.json({ error: 'Read-only access' }, { status: 403 })

  const body = await req.json()
  const parsed = credentialSchema.safeParse(body)
  if (!parsed.success) return Response.json({ error: parsed.error.format() }, { status: 400 })

  try {
    const secretEnc = encryptSecret(parsed.data.password)
    const created = await prisma.credential.create({
      data: {
        projectId: project.id,
        label: parsed.data.label,
        username: parsed.data.username || null,
        secretEnc,
      },
    })
    return Response.json({ id: created.id, label: created.label, username: created.username, masked: true }, { status: 201 })
  } catch (e: any) {
    return Response.json({ error: e?.message || 'Failed to save' }, { status: 500 })
  }
}
