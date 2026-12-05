-- AlterEnum
ALTER TYPE "UserStatus" ADD VALUE 'INACTIVE';

-- AlterTable
ALTER TABLE "users" ADD COLUMN "deleted_at" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "members" ADD COLUMN "deleted_at" TIMESTAMPTZ;
