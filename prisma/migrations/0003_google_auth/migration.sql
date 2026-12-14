-- AlterTable
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "google_sub" VARCHAR(64);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "users_google_sub_key" ON "users"("google_sub");
