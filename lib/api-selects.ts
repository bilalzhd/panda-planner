import type { Prisma } from '@prisma/client'

/**
 * Fields of a User that are safe to send to a browser or API client.
 * Never use `include: { assignedTo: true }` / `{ author: true }` in an API response:
 * that returns the whole row, including `credentialsPinHash` and `clerkId`.
 */
export const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  image: true,
} satisfies Prisma.UserSelect

/** The small subset of a Project that task listings need (skips notesHtml, SEO settings, ...). */
export const projectSummarySelect = {
  id: true,
  name: true,
  color: true,
  archivedAt: true,
} satisfies Prisma.ProjectSelect

/** Lean task shape for list endpoints. */
export const taskListSelect = {
  id: true,
  projectId: true,
  parentId: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  dueDate: true,
  recurring: true,
  frequency: true,
  interval: true,
  byWeekday: true,
  createdAt: true,
  updatedAt: true,
  project: { select: projectSummarySelect },
  assignedTo: { select: publicUserSelect },
  createdBy: { select: publicUserSelect },
} satisfies Prisma.TaskSelect
