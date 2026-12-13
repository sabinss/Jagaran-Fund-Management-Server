-- Generated member code, e.g. SAB-SHR-001. Nullable so existing rows and
-- fixtures stay valid; the API always sets it when a member is created.
ALTER TABLE "members" ADD COLUMN "member_code" VARCHAR(30);

UPDATE "members"
SET "member_code" =
  UPPER(LEFT((regexp_split_to_array(btrim("full_name"), '\s+'))[1], 3))
  || '-' ||
  UPPER(LEFT(
    (regexp_split_to_array(btrim("full_name"), '\s+'))[
      cardinality(regexp_split_to_array(btrim("full_name"), '\s+'))
    ],
    3
  ))
  || '-' ||
  LPAD("member_number"::text, 3, '0')
WHERE "member_code" IS NULL
  AND btrim("full_name") <> '';

CREATE UNIQUE INDEX "members_member_code_key" ON "members"("member_code");
