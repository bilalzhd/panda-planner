-- Read tracking for direct messages (drives the unread badge).
ALTER TABLE "UserMessage" ADD COLUMN IF NOT EXISTS "readAt" TIMESTAMP(3);

-- Existing history counts as read, otherwise everyone gets a huge badge on first load.
-- Only touches rows that have never been marked, and only the first time the column is added.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "UserMessage" WHERE "readAt" IS NOT NULL) THEN
    UPDATE "UserMessage" SET "readAt" = "createdAt" WHERE "readAt" IS NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "UserMessage_receiverId_readAt_idx" ON "UserMessage"("receiverId", "readAt");
