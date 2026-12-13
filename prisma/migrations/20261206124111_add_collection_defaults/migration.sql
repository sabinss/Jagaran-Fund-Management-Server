-- AlterTable
ALTER TABLE "group_settings" ADD COLUMN     "default_deposit_amount" DECIMAL(15,2) NOT NULL DEFAULT 500,
ADD COLUMN     "default_interest_rate" DECIMAL(5,2) NOT NULL DEFAULT 2,
ADD COLUMN     "default_kosh_amount" DECIMAL(15,2) NOT NULL DEFAULT 100;
