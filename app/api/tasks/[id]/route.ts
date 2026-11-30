import { prisma } from '@/lib/prisma'
import { taskSchema } from '@/lib/validators'
import { NextRequest } from 'next/server'
import { requireUser, projectWhereForUser, ensureProjectPermission } from '@/lib/tenant'
import { sendTaskAssignedEmail, sendTaskStatusChangedEmail } from '@/lib/email'
import { getAssignedUserIds, normalizeAssignedUserIds } from '@/lib/task-assignees'
import { publicUserSelect } from '@/lib/api-selects'
import { attachmentPublicSelect, removeAttachmentFiles } from '@/lib/attachments'

type Params = { params: Promise<{ id: string }> }

export async function GET(_req: NextRequest, props: Params) {
  const params = await props.params;
  const { user, workspaceId } = await requireUser()
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const projectWhere = await projectWhereForUser(user.id)
  const task = await prisma.task.findFirst({
    where: { id: params.id, project: projectWhere },
    include: { project: true, assignedTo: { select: publicUserSelect }, createdBy: { select: publicUserSelect }, comments: { include: { author: { select: publicUserSelect } } }, attachments: { select: attachmentPublicSelect }, timesheets: true },
  })
  if (!task) return Response.json({ error: 'Not found' }, { status: 404 })
  return Response.json(task)
}

export async function PATCH(req: NextRequest, props: Params) {
  const params = await props.params;
  const { user, workspaceId } = await requireUser()
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const projectWhere = await projectWhereForUser(user.id)
  const existing = await prisma.task.findFirst({
    where: { id: params.id, project: projectWhere },
    include: { project: true, assignedTo: { select: publicUserSelect } },
  })
  if (!existing) return Response.json({ error: 'Not found' }, { status: 404 })
  const body = await req.json()
  const parsed = taskSchema.partial().safeParse(body)
  if (!parsed.success) return Response.json({ error: parsed.error.format() }, { status: 400 })
  const { dueDate, assignedToId: _assignedToId, assignedToIds: _assignedToIds, ...rest } = parsed.data
  const canEdit = await ensureProjectPermission(user, existing.projectId, 'EDIT')
  if (!canEdit) return Response.json({ error: 'Read-only access' }, { status: 403 })
  const { ids: nextAssignedToIds, provided: assigneesProvided } = normalizeAssignedUserIds(parsed.data)
  const statusChanged = typeof rest.status !== 'undefined' && rest.status !== existing.status && typeof rest.status === 'string'
  const task = await prisma.task.update({
    where: { id: params.id },
    data: {
      ...rest,
      dueDate: dueDate ? new Date(dueDate) : undefined,
      assignedTo: assigneesProvided ? { set: nextAssignedToIds.map((id) => ({ id })) } : undefined,
    },
    include: { project: true, assignedTo: { select: publicUserSelect }, createdBy: { select: publicUserSelect }, comments: { include: { author: { select: publicUserSelect } } }, attachments: { select: attachmentPublicSelect }, timesheets: true },
  })
  if (assigneesProvided) {
    const previousAssigneeIds = new Set(getAssignedUserIds(existing))
    for (const assignee of task.assignedTo) {
      if (!assignee.email || previousAssigneeIds.has(assignee.id)) continue
      try {
        await sendTaskAssignedEmail({ to: assignee.email, task })
      } catch (e) {
        console.error('Failed to send assignment email:', e)
      }
    }
  }
  if (statusChanged && task.createdBy?.email && existing.createdById) {
    try {
      await sendTaskStatusChangedEmail({
        to: task.createdBy.email,
        task,
        previousStatus: existing.status,
        updatedBy: { name: user.name, email: user.email },
      })
    } catch (e) {
      console.error('Failed to send status change email:', e)
    }
  }
  return Response.json(task)
}

export async function DELETE(_req: NextRequest, props: Params) {
  const params = await props.params;
  const { user, workspaceId } = await requireUser()
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const projectWhere = await projectWhereForUser(user.id)
  const existing = await prisma.task.findFirst({ where: { id: params.id, project: projectWhere } })
  if (!existing) return Response.json({ error: 'Not found' }, { status: 404 })
  const canEdit = await ensureProjectPermission(user, existing.projectId, 'EDIT')
  if (!canEdit) return Response.json({ error: 'Read-only access' }, { status: 403 })
  // Delete dependent records first to avoid FK constraint errors
  const files = await prisma.attachment.findMany({ where: { taskId: params.id }, select: { storagePath: true } })
  await prisma.comment.deleteMany({ where: { taskId: params.id } })
  await prisma.attachment.deleteMany({ where: { taskId: params.id } })
  await prisma.timesheet.deleteMany({ where: { taskId: params.id } })
  await prisma.taskSchedule.deleteMany({ where: { taskId: params.id } })
  await prisma.task.delete({ where: { id: params.id } })
  await removeAttachmentFiles(files.map((f) => f.storagePath))
  return new Response(null, { status: 204 })
}
