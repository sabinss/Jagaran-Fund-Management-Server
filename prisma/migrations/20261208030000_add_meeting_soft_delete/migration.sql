-- Soft-delete support for meetings: who, when and why.
ALTER TABLE "meetings"
  ADD COLUMN "deleted_at"    TIMESTAMPTZ,
  ADD COLUMN "deleted_by"    UUID,
  ADD COLUMN "delete_reason" VARCHAR(500);

-- A period must stay unique only among live meetings, otherwise a deleted
-- meeting would block creating the correct one for the same month.
-- NOTE: Prisma cannot model a partial index. `prisma migrate dev` may offer to
-- drop "meetings_period_active_key" as drift; do not accept that.
DROP INDEX "meetings_period_key";
CREATE INDEX "meetings_period_idx" ON "meetings"("period");
CREATE UNIQUE INDEX "meetings_period_active_key" ON "meetings"("period") WHERE "deleted_at" IS NULL;

-- New permission, granted to admin only.
INSERT INTO "permissions" ("id", "code", "module", "description", "created_at")
VALUES (gen_random_uuid(), 'meetings:delete', 'meetings', 'meetings — delete', now())
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."code" = 'meetings:delete'
WHERE r."name" = 'admin'
ON CONFLICT DO NOTHING;
