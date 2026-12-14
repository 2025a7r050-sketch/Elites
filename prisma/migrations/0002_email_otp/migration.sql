-- AlterTable
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email" VARCHAR(255);

-- Backfill any existing rows created under phone_number schema
UPDATE "users"
SET "email" = "id"::text || '@legacy.local'
WHERE "email" IS NULL;

-- Enforce NOT NULL after backfill
ALTER TABLE "users" ALTER COLUMN "email" SET NOT NULL;

-- DropIndex
DROP INDEX IF EXISTS "users_phone_number_key";

-- AlterTable
ALTER TABLE "users" DROP COLUMN IF EXISTS "phone_number";

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "users_email_key" ON "users"("email");
