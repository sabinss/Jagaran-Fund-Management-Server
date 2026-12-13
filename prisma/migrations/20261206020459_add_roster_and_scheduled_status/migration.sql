-- AlterEnum
ALTER TYPE "MeetingStatus" ADD VALUE 'SCHEDULED';

-- AlterTable
ALTER TABLE "group_settings" ADD COLUMN     "last_roster_index" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "meetings" ADD COLUMN     "agenda_assignee_id" UUID,
ADD COLUMN     "auto_created" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "agenda_roster_entries" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agenda_roster_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agenda_roster_entries_member_id_key" ON "agenda_roster_entries"("member_id");

-- CreateIndex
CREATE INDEX "agenda_roster_entries_sort_order_idx" ON "agenda_roster_entries"("sort_order");

-- AddForeignKey
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_agenda_assignee_id_fkey" FOREIGN KEY ("agenda_assignee_id") REFERENCES "members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agenda_roster_entries" ADD CONSTRAINT "agenda_roster_entries_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;
