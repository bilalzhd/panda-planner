-- Performance indexes. IF NOT EXISTS because production deploys run `prisma db push`, which may have created them already.
-- CreateIndex
CREATE INDEX IF NOT EXISTS "Project_teamId_archivedAt_idx" ON "Project"("teamId", "archivedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProjectAccess_userId_idx" ON "ProjectAccess"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Credential_projectId_idx" ON "Credential"("projectId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_projectId_status_idx" ON "Task"("projectId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_projectId_dueDate_idx" ON "Task"("projectId", "dueDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_dueDate_idx" ON "Task"("dueDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_parentId_idx" ON "Task"("parentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Timesheet_taskId_idx" ON "Timesheet"("taskId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Timesheet_userId_date_idx" ON "Timesheet"("userId", "date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskSchedule_taskId_idx" ON "TaskSchedule"("taskId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskSchedule_userId_idx" ON "TaskSchedule"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Comment_taskId_createdAt_idx" ON "Comment"("taskId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Attachment_taskId_idx" ON "Attachment"("taskId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Membership_userId_idx" ON "Membership"("userId");

