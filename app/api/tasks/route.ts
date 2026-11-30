import { prisma } from '@/lib/prisma'
import { taskSchema } from '@/lib/validators'
import { NextRequest } from 'next/server'
import { requireUser, projectWhereForUser, ensureProjectPermission } from '@/lib/tenant'
import { sendTaskAssignedEmail } from '@/lib/email'
import { normalizeAssignedUserIds } from '@/lib/task-assignees'
import { taskListSelect, publicUserSelect } from '@/lib/api-selects'
import { parseTaskListQuery } from '@/lib/task-query'

// Query params: projectId, assignedToId, status (one or comma-separated), pending=true (not DONE),
// limit (default 1000, max 2000), offset. Response headers: X-Total-Count, X-Has-More.
export async function GET(req: NextRequest) {
  try {
    const { user, workspaceId } = await requireUser()
    if (!workspaceId) {
      return Response.json({ error: 'Select a workspace first' }, { status: 400 })
    }
    const { searchParams } = new URL(req.url)
    const query = parseTaskListQuery(searchParams)
    if (!query.ok) return Response.json({ error: query.error }, { status: 400 })

    const projectWhere = await projectWhereForUser(user.id)
    const projectId = searchParams.get('projectId') || undefined
    const assignedToId = searchParams.get('assignedToId') || undefined
    const where = {
      project: projectWhere,
      projectId,
      assignedTo: assignedToId ? { some: { id: assignedToId } } : undefined,
      status: query.statuses ? { in: query.statuses } : undefined,
    }

    const [total, tasks] = await Promise.all([
      prisma.task.count({ where }),
      prisma.task.findMany({
        where,
        select: taskListSelect,
        // id as the last key keeps paging stable when due dates / timestamps tie
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
        take: query.limit,
        skip: query.offset,
      }),
    ])
    return Response.json(tasks, {
      headers: {
        'X-Total-Count': String(total),
        'X-Has-More': String(query.offset + tasks.length < total),
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (e: any) {
    if (e?.message === 'Unauthorized') return Response.json({ error: 'Unauthorized' }, { status: 401 })
    console.error('GET /api/tasks failed:', e)
    return Response.json({ error: 'Failed to load tasks' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json()
  const parsed = taskSchema.safeParse(body)
  if (!parsed.success) return Response.json({ error: parsed.error.format() }, { status: 400 })
  const { user, workspaceId } = await requireUser()
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const projectWhere = await projectWhereForUser(user.id)
  const project = await prisma.project.findFirst({ where: { id: parsed.data.projectId, AND: [projectWhere] } })
  if (!project) return Response.json({ error: 'Forbidden' }, { status: 403 })
  const canEdit = await ensureProjectPermission(user, project.id, 'EDIT')
  if (!canEdit) {
    return Response.json({ error: 'Read-only access' }, { status: 403 })
  }
  const { dueDate, ...rest } = parsed.data
  const { ids: assignedToIds } = normalizeAssignedUserIds(rest, {
    fallbackUserId: user.id,
    treatMissingAsFallback: true,
  })
  const task = await prisma.task.create({
    data: {
      projectId: rest.projectId,
      title: rest.title,
      description: rest.description,
      recurring: rest.recurring,
      frequency: rest.frequency,
      interval: rest.interval,
      byWeekday: rest.byWeekday,
      priority: rest.priority,
      status: rest.status,
      createdById: user.id,
      dueDate: dueDate ? new Date(dueDate) : null,
      assignedTo: assignedToIds.length ? { connect: assignedToIds.map((id) => ({ id })) } : undefined,
    },
    include: { project: true, assignedTo: { select: publicUserSelect }, createdBy: { select: publicUserSelect } },
  })
  for (const assignee of task.assignedTo) {
    if (!assignee.email) continue
    try {
      await sendTaskAssignedEmail({ to: assignee.email, task })
    } catch (e) {
      console.error('Failed to send assignment email:', e)
    }
  }
  return Response.json(task, { status: 201 })
}
