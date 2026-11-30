import { prisma } from '@/lib/prisma'
import { NextRequest } from 'next/server'
import { requireUser, projectWhereForUser, ensureProjectPermission } from '@/lib/tenant'
import { removeAttachmentFiles } from '@/lib/attachments'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string }> }

export async function DELETE(_req: NextRequest, props: Params) {
  const params = await props.params
  const { user, workspaceId } = await requireUser()
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const projectWhere = await projectWhereForUser(user.id)
  const att = await prisma.attachment.findFirst({
    where: { id: params.id, task: { project: projectWhere } },
    select: { id: true, storagePath: true, task: { select: { projectId: true } } },
  })
  if (!att) return Response.json({ error: 'Not found' }, { status: 404 })
  const canEdit = await ensureProjectPermission(user, att.task.projectId, 'EDIT')
  if (!canEdit) return Response.json({ error: 'Read-only access' }, { status: 403 })
  await prisma.attachment.delete({ where: { id: att.id } })
  await removeAttachmentFiles([att.storagePath])
  return new Response(null, { status: 204 })
}
