import { TaskStatus } from '@prisma/client'

export const TASK_STATUSES = Object.values(TaskStatus) as TaskStatus[]
export const DEFAULT_TASK_LIMIT = 1000
export const MAX_TASK_LIMIT = 2000

export type TaskListQuery =
  | { ok: true; statuses: TaskStatus[] | undefined; limit: number; offset: number }
  | { ok: false; error: string }

/**
 * Parses the query string of GET /api/tasks.
 *   status=TODO | status=TODO,IN_PROGRESS | pending=true (everything except DONE)
 *   limit (default 1000, max 2000), offset (default 0)
 */
export function parseTaskListQuery(params: URLSearchParams): TaskListQuery {
  let statuses: TaskStatus[] | undefined

  const rawStatus = params.get('status')
  if (rawStatus) {
    const parts = rawStatus.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
    const invalid = parts.filter((s) => !TASK_STATUSES.includes(s as TaskStatus))
    if (invalid.length) {
      return { ok: false, error: `Invalid status: ${invalid.join(', ')}. Use one of ${TASK_STATUSES.join(', ')}` }
    }
    statuses = Array.from(new Set(parts)) as TaskStatus[]
  } else if (['1', 'true', 'yes'].includes((params.get('pending') || '').toLowerCase())) {
    statuses = TASK_STATUSES.filter((s) => s !== 'DONE')
  }

  const limitRaw = params.get('limit')
  const offsetRaw = params.get('offset')
  const limit = limitRaw === null ? DEFAULT_TASK_LIMIT : Number(limitRaw)
  const offset = offsetRaw === null ? 0 : Number(offsetRaw)
  if (!Number.isInteger(limit) || limit < 1) return { ok: false, error: 'limit must be a positive integer' }
  if (!Number.isInteger(offset) || offset < 0) return { ok: false, error: 'offset must be a non-negative integer' }

  return { ok: true, statuses, limit: Math.min(limit, MAX_TASK_LIMIT), offset }
}
