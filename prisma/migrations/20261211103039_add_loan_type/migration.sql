-- CreateEnum
CREATE TYPE "LoanType" AS ENUM ('NORMAL', 'EMERGENCY');

-- AlterTable
ALTER TABLE "loans" ADD COLUMN     "loan_type" "LoanType" NOT NULL DEFAULT 'NORMAL';
