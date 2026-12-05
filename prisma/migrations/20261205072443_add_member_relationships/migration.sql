-- CreateTable
CREATE TABLE "member_relationships" (
    "id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "related_member_id" UUID NOT NULL,
    "relationship" VARCHAR(20) NOT NULL,

    CONSTRAINT "member_relationships_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "member_relationships_member_id_related_member_id_key" ON "member_relationships"("member_id", "related_member_id");

-- AddForeignKey
ALTER TABLE "member_relationships" ADD CONSTRAINT "member_relationships_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_relationships" ADD CONSTRAINT "member_relationships_related_member_id_fkey" FOREIGN KEY ("related_member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;
