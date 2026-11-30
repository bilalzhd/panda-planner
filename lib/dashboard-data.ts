import type { Prisma, PrismaClient, TaskStatus } from '@prisma/client'
import { publicUserSelect } from '@/lib/api-selects'

/**
 * Data for the dashboard, computed in the database.
 *
 * The page used to load every task and timesheet the user could see (all statuses, all time) and
 * then filter/sort/count them in JavaScript. That grows without bound; here every card only
 * fetches the handful of rows it displays, plus COUNT/SUM aggregates.
 */

const KANBAN_STATUSES: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'DONE']
const KANBAN_LIMIT = 5
const WEEK_MS = 7 * 24 * 3600 * 1000

const withAssignees = { assignedTo: { select: publicUserSelect } } satisfies Prisma.TaskInclude

export type DashboardBounds = { startOfToday: Date; startOfTomorrow: Date; weekAgo: Date }

export function dashboardBounds(now: Date = new Date()): DashboardBounds {
  const startOfToday = new Date(now.toDateString())
  const startOfTomorrow = new Date(startOfToday)
  startOfTomorrow.setDate(startOfTomorrow.getDate() + 1)
  return { startOfToday, startOfTomorrow, weekAgo: new Date(now.getTime() - WEEK_MS) }
}

export async function getDashboardData(
  prisma: PrismaClient,
  userId: string,
  projectWhere: Prisma.ProjectWhereInput,
  now: Date = new Date(),
) {
  const { startOfToday, startOfTomorrow, weekAgo } = dashboardBounds(now)
  const taskScope = { project: projectWhere }
  const mine = { assignedTo: { some: { id: userId } } } satisfies Prisma.TaskWhereInput

  const projects = await prisma.project.findMany({
    where: projectWhere,
    select: { id: true, name: true, color: true },
    orderBy: { createdAt: 'desc' },
  })
  const progressProjectIds = projects.slice(0, 3).map((p) => p.id)

  // Priority is an enum declared LOW < MEDIUM < HIGH, so `desc` puts HIGH first.
  const byPriorityThenDue: Prisma.TaskOrderByWithRelationInput[] = [{ priority: 'desc' }, { dueDate: 'asc' }]

  const kanbanQueries = KANBAN_STATUSES.flatMap((status) => {
    const base = { ...taskScope, status }
    const query = (where: Prisma.TaskWhereInput) =>
      prisma.task.findMany({
        where: { ...base, ...where },
        include: withAssignees,
        orderBy: { updatedAt: 'desc' },
        take: KANBAN_LIMIT,
      })
    // Same ordering the board applies client-side: own tasks, then unassigned, then others;
    // newest update first inside each group. Querying the three groups separately keeps it exact.
    return [
      query(mine),
      query({ assignedTo: { none: {} } }),
      query({ AND: [{ assignedTo: { some: {} } }, { assignedTo: { none: { id: userId } } }] }),
    ]
  })

  const [
    tasksToday,
    yourUpcoming,
    overdueYours,
    openTasks,
    doneThisWeek,
    hours,
    progressGroups,
    ...kanbanGroups
  ] = await Promise.all([
    prisma.task.findMany({
      where: { ...taskScope, dueDate: { gte: startOfToday, lt: startOfTomorrow } },
      include: withAssignees,
      orderBy: { dueDate: 'asc' },
    }),
    prisma.task.findMany({
      where: { ...taskScope, ...mine, status: { not: 'DONE' }, dueDate: { gte: startOfToday } },
      include: withAssignees,
      orderBy: byPriorityThenDue,
      take: 9,
    }),
    prisma.task.findMany({
      where: { ...taskScope, ...mine, status: { not: 'DONE' }, dueDate: { lt: startOfToday } },
      include: withAssignees,
      orderBy: byPriorityThenDue,
      take: 6,
    }),
    prisma.task.count({ where: { ...taskScope, status: 'TODO' } }),
    prisma.task.count({ where: { ...taskScope, status: 'DONE', updatedAt: { gt: weekAgo } } }),
    prisma.timesheet.aggregate({ where: { task: taskScope }, _sum: { hours: true } }),
    progressProjectIds.length
      ? prisma.task.groupBy({
          by: ['projectId', 'status'],
          where: { projectId: { in: progressProjectIds } },
          _count: { _all: true },
        })
      : Promise.resolve([] as { projectId: string; status: TaskStatus; _count: { _all: number } }[]),
    ...kanbanQueries,
  ])

  // Kanban: per status, own -> unassigned -> others, trimmed to the column limit.
  const kanbanTasks = KANBAN_STATUSES.flatMap((_, i) =>
    [...kanbanGroups[i * 3], ...kanbanGroups[i * 3 + 1], ...kanbanGroups[i * 3 + 2]].slice(0, KANBAN_LIMIT),
  )

  const progress = progressProjectIds.map((id) => {
    const rows = progressGroups.filter((g) => g.projectId === id)
    const total = rows.reduce((acc, g) => acc + g._count._all, 0)
    const done = rows.filter((g) => g.status === 'DONE').reduce((acc, g) => acc + g._count._all, 0)
    return { projectId: id, total, done, pct: total ? Math.round((done / total) * 100) : 0 }
  })

  return {
    projects,
    tasksToday,
    yourUpcoming,
    overdueYours,
    openTasks,
    doneThisWeek,
    hoursLogged: Number(hours._sum.hours ?? 0),
    progress,
    kanbanTasks,
  }
}
