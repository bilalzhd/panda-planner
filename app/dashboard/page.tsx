import { prisma } from '@/lib/prisma'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { TaskCard } from '@/components/task-card'
import { KanbanBoard } from '@/components/kanban-board'
import { requireUser, projectWhereForUser } from '@/lib/tenant'
import { Progress } from '@/components/ui/progress'
import { assignmentRank } from '@/lib/task-assignees'
import { getDashboardData } from '@/lib/dashboard-data'

export const dynamic = 'force-dynamic'

async function getData() {
  const { user } = await requireUser()
  const projectWhere = await projectWhereForUser(user.id)
  const data = await getDashboardData(prisma, user.id, projectWhere)
  return { ...data, user }
}

export default async function DashboardPage() {
  const { projects, tasksToday, yourUpcoming, overdueYours, openTasks, doneThisWeek, hoursLogged, progress, kanbanTasks, user } =
    await getData()
  const projectById = Object.fromEntries(projects.map((p) => [p.id, p]))
  const progressByProject = Object.fromEntries(progress.map((x) => [x.projectId, x]))
  const prRank = (p?: string | null) => (p === 'HIGH' ? 0 : p === 'MEDIUM' ? 1 : 2)
  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="font-semibold">Active Projects</CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold">{projects.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="font-semibold">Open Tasks</CardHeader>
          <CardContent><div className="text-3xl font-semibold">{openTasks}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="font-semibold">Completed This Week</CardHeader>
          <CardContent><div className="text-3xl font-semibold">{doneThisWeek}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="font-semibold">Hours Logged</CardHeader>
          <CardContent><div className="text-3xl font-semibold">{hoursLogged.toFixed(2)}</div></CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="md:col-span-2">
          <CardHeader className="font-semibold">Your Upcoming Tasks</CardHeader>
          <CardContent>
            {yourUpcoming.length === 0 && (
              <div className="flex h-40 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-white/60">No upcoming tasks</div>
            )}
            {yourUpcoming.length > 0 && (
              <div className="grid auto-rows-fr grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {yourUpcoming
                  .slice()
                  .slice(0, 9)
                  .map((t) => (
                    <TaskCard key={t.id} task={t as any} projectName={projectById[(t as any).projectId]?.name} />
                  ))}
              </div>
            )}
          </CardContent>
        </Card>
        {/* Right sidebar column stacking Upcoming + Progress to avoid layout breaks */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="font-semibold">Overdue Tasks</CardHeader>
            <CardContent>
              {overdueYours.length === 0 && (
                <div className="flex h-32 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-white/60">No overdue tasks 🎉</div>
              )}
              {overdueYours.length > 0 && (
                <div className="grid grid-cols-1 gap-3">
                  {overdueYours.slice(0, 6).map((t) => (<TaskCard key={t.id} task={t as any} />))}
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="font-semibold">Tasks Due Today</CardHeader>
            <CardContent>
              {tasksToday.length === 0 && (
                <div className="flex h-40 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-white/60">No tasks due today</div>
              )}
              {tasksToday.length > 0 && (
                <div className="grid grid-cols-1 gap-3">
                  {tasksToday
                    .slice()
                    .sort((a, b) => {
                      // Priority first, then ownership, then due time
                      const pa = prRank((a as any).priority)
                      const pb = prRank((b as any).priority)
                      if (pa !== pb) return pa - pb
                      const ra = assignmentRank(a as any, user.id)
                      const rb = assignmentRank(b as any, user.id)
                      if (ra !== rb) return ra - rb
                      // Secondary: earlier due dates first
                      return new Date(a.dueDate || 0).getTime() - new Date(b.dueDate || 0).getTime()
                    })
                    .slice(0, 6)
                    .map((t) => (<TaskCard key={t.id} task={t as any} />))}
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="font-semibold">Project Progress</CardHeader>
            <CardContent className="min-h-40">
              {projects.length === 0 && <div className="text-sm text-white/60">No projects</div>}
              {projects.slice(0, 3).map((p) => {
                const pct = progressByProject[p.id]?.pct ?? 0
                return (
                  <div key={p.id} className="mb-3">
                    <div className="mb-1 text-sm flex items-center gap-2">
                      <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: (p.color || '#9ca3af') as any }} />
                      <span>{p.name}</span>
                      <span className="text-white/50">{pct}%</span>
                    </div>
                    <Progress value={pct} />
                  </div>
                )
              })}
            </CardContent>
          </Card>
        </div>
      </div>

      <div>
        <div className="mb-2 text-sm font-semibold">Global To-Do</div>
        <KanbanBoard tasks={kanbanTasks as any} currentUserId={user.id} limitPerColumn={5} showViewAllLinks />
      </div>

      {/* Invite form moved to Team page */}
    </div>
  )
}
