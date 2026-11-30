/**
 * Compares the dashboard's old in-memory logic with lib/dashboard-data.ts on the same random data.
 * Run against a scratch database only:
 *   DATABASE_URL=postgresql://... npx tsx scripts/dashboard-equivalence.test.ts
 */
import { PrismaClient } from '@prisma/client'
import { getDashboardData } from '../lib/dashboard-data'
import { assignmentRank, isAssignedToUser } from '../lib/task-assignees'

if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || '')) throw new Error('Refusing to run against a non-local database')
const prisma = new PrismaClient()

let seed = Number(process.env.SEED || 7)
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]

const STATUSES = ['TODO', 'IN_PROGRESS', 'CLIENT_REVIEW', 'DONE'] as const
const PRIOS = ['LOW', 'MEDIUM', 'HIGH'] as const
const DAY = 24 * 3600 * 1000

async function reset() {
  await prisma.timesheet.deleteMany(); await prisma.task.deleteMany(); await prisma.project.deleteMany()
  await prisma.membership.deleteMany(); await prisma.team.deleteMany(); await prisma.user.deleteMany()
}

async function main() {
  await reset()
  const now = new Date()
  const users = await Promise.all(['a', 'b', 'c'].map((n) => prisma.user.create({ data: { name: n, email: `${n}@t.dev` } })))
  const me = users[0]
  const team = await prisma.team.create({ data: { name: 't', ownerId: me.id } })
  const projects = []
  for (let i = 0; i < 6; i++) {
    projects.push(await prisma.project.create({
      data: { name: `p${i}`, teamId: team.id, color: '#abc', archivedAt: i === 5 ? new Date() : null, createdAt: new Date(now.getTime() - i * 1000) },
    }))
  }
  const todayStart = new Date(now.toDateString())
  let updatedTick = 0
  for (let i = 0; i < 400; i++) {
    const r = rnd()
    // due dates: some null, some overdue, some today, some future; many ties on purpose
    const dueDate = r < 0.2 ? null : new Date(todayStart.getTime() + Math.floor((rnd() * 14 - 5)) * DAY + (rnd() < 0.5 ? 0 : 9 * 3600 * 1000))
    const nAssign = pick([0, 0, 1, 1, 2])
    const assignees = [...users].sort(() => rnd() - 0.5).slice(0, nAssign)
    const task = await prisma.task.create({
      data: {
        projectId: pick(projects).id, title: `t${i}`, status: pick([...STATUSES]), priority: pick([...PRIOS]), dueDate,
        updatedAt: new Date(now.getTime() - (updatedTick++) * 60000 - Math.floor(rnd() * 20) * DAY), // unique-ish
        assignedTo: { connect: assignees.map((u) => ({ id: u.id })) },
      },
    })
    if (rnd() < 0.5) await prisma.timesheet.create({ data: { taskId: task.id, userId: me.id, hours: (Math.floor(rnd() * 40) / 4).toFixed(2), date: now } })
  }

  const projectWhere = { AND: [{ teamId: team.id }, { archivedAt: null }] }

  // ---------- OLD logic (copied from the previous dashboard page) ----------
  const [oProjects, oToday, allTasks, timesheets] = await Promise.all([
    prisma.project.findMany({ where: projectWhere, orderBy: { createdAt: 'desc' } }),
    prisma.task.findMany({
      // OLD upper bound was `now + 24h` (so tomorrow's tasks showed under "Due Today"); the intended
      // bound is the start of tomorrow, which is what the label says and what the new code uses.
      where: { project: projectWhere, dueDate: { gte: new Date(new Date().toDateString()), lt: new Date(new Date(new Date().toDateString()).getTime() + DAY) } },
      include: { assignedTo: true }, orderBy: { dueDate: 'asc' },
    }),
    prisma.task.findMany({ where: { project: projectWhere }, include: { assignedTo: true }, orderBy: { createdAt: 'desc' } }),
    prisma.timesheet.findMany({ where: { task: { project: projectWhere } } }),
  ])
  const startOfToday = new Date(new Date().toDateString())
  const prRank = (p?: string | null) => (p === 'HIGH' ? 0 : p === 'MEDIUM' ? 1 : 2)
  const sorter = (a: any, b: any) => prRank(a.priority) - prRank(b.priority) || new Date(a.dueDate || 0).getTime() - new Date(b.dueDate || 0).getTime()
  const oUpcoming = allTasks.filter((t) => isAssignedToUser(t, me.id) && t.status !== 'DONE' && t.dueDate && new Date(t.dueDate) >= startOfToday).sort(sorter)
  const oOverdue = allTasks.filter((t) => isAssignedToUser(t, me.id) && t.status !== 'DONE' && t.dueDate && new Date(t.dueDate) < startOfToday).sort(sorter)
  const oOpen = allTasks.filter((t) => t.status === 'TODO').length
  const oDoneWeek = allTasks.filter((t) => t.status === 'DONE' && t.updatedAt > new Date(Date.now() - 7 * DAY)).length
  const oHours = timesheets.reduce((acc, t) => acc + Number(t.hours), 0)
  const oProgress = oProjects.slice(0, 3).map((p) => {
    const ts = allTasks.filter((t) => t.projectId === p.id)
    const done = ts.filter((t) => t.status === 'DONE').length
    return { projectId: p.id, pct: ts.length ? Math.round((done / ts.length) * 100) : 0 }
  })
  const sortOwnFirst = (list: any[]) => [...list].sort((a, b) => assignmentRank(a, me.id) - assignmentRank(b, me.id) || b.updatedAt.getTime() - a.updatedAt.getTime())
  const oKanban = (['TODO', 'IN_PROGRESS', 'DONE'] as const).map((s) => sortOwnFirst(allTasks.filter((t) => t.status === s)).slice(0, 5).map((t) => t.id))

  const quirky = await prisma.task.count({ where: { project: projectWhere, dueDate: { gte: new Date(new Date().toDateString()), lt: new Date(new Date().setDate(new Date().getDate() + 1)) } } })
  console.log(`info: old 'due today' window returned ${quirky} tasks, due-today-by-label is ${oToday.length} (${quirky - oToday.length} tomorrow tasks were wrongly included)`)

  // ---------- NEW logic ----------
  const n = await getDashboardData(prisma, me.id, projectWhere)
  const nKanban = (['TODO', 'IN_PROGRESS', 'DONE'] as const).map((s) => {
    const col = n.kanbanTasks.filter((t) => t.status === s)
    return sortOwnFirst(col).slice(0, 5).map((t) => t.id)
  })

  // ---------- compare ----------
  const key = (t: any) => `${t.priority}|${t.dueDate?.toISOString()}`
  const checks: [string, boolean, any?, any?][] = []
  const eq = (name: string, a: any, b: any) => checks.push([name, JSON.stringify(a) === JSON.stringify(b), a, b])
  eq('project count', oProjects.length, n.projects.length)
  eq('project order', oProjects.map((p) => p.id), n.projects.map((p) => p.id))
  eq('open tasks', oOpen, n.openTasks)
  eq('done this week', oDoneWeek, n.doneThisWeek)
  eq('hours logged', Number(oHours.toFixed(2)), Number(n.hoursLogged.toFixed(2)))
  eq('progress %', oProgress, n.progress.map((p) => ({ projectId: p.projectId, pct: p.pct })))
  eq('due today (ids, any order)', oToday.map((t) => t.id).sort(), n.tasksToday.map((t) => t.id).sort())
  eq('your upcoming (top 9, by priority/due)', oUpcoming.slice(0, 9).map(key), n.yourUpcoming.map(key))
  eq('your overdue (top 6, by priority/due)', oOverdue.slice(0, 6).map(key), n.overdueYours.map(key))
  eq('kanban columns (TODO / IN_PROGRESS / DONE top 5)', oKanban, nKanban)
  // assignee payload must not contain private user columns
  const leaks = [...n.tasksToday, ...n.yourUpcoming, ...n.overdueYours, ...n.kanbanTasks].flatMap((t) => t.assignedTo).filter((u: any) => 'credentialsPinHash' in u || 'clerkId' in u)
  eq('no private user fields in payload', leaks.length, 0)

  let bad = 0
  for (const [name, ok, a, b] of checks) {
    console.log(ok ? 'PASS' : 'FAIL', name)
    if (!ok) { bad++; console.log('  old:', JSON.stringify(a)?.slice(0, 300), '\n  new:', JSON.stringify(b)?.slice(0, 300)) }
  }
  console.log(`seed=${process.env.SEED || 7} tasks=${allTasks.length} upcoming=${oUpcoming.length} overdue=${oOverdue.length} today=${oToday.length}`)
  console.log(bad ? `${bad} FAILED` : `all ${checks.length} checks pass`)
  await prisma.$disconnect()
  process.exit(bad ? 1 : 0)
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1) })
