-- CreateTable
CREATE TABLE "collection_remarks" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "remarks" VARCHAR(500) NOT NULL,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "collection_remarks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "collection_remarks_period_idx" ON "collection_remarks"("period");

-- CreateIndex
CREATE UNIQUE INDEX "collection_remarks_member_id_period_key" ON "collection_remarks"("member_id", "period");

-- AddForeignKey
ALTER TABLE "collection_remarks" ADD CONSTRAINT "collection_remarks_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;
