-- Brute-force protection for the credentials PIN. All additive; existing rows get the defaults.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "credentialsPinAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "credentialsPinAttemptAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "credentialsPinLockouts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "credentialsPinLockedUntil" TIMESTAMP(3);
