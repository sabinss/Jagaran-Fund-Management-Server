-- CreateTable
CREATE TABLE "group_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "name" VARCHAR(120) NOT NULL,
    "address" VARCHAR(255),
    "registration_number" VARCHAR(60),
    "founded_on" DATE,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "group_settings_pkey" PRIMARY KEY ("id")
);

-- Only one settings row can exist.
ALTER TABLE "group_settings" ADD CONSTRAINT "group_settings_single_row" CHECK ("id" = 1);

-- Placeholder profile; the admin edits it from Settings.
INSERT INTO "group_settings" ("id", "name", "updated_at")
VALUES (1, 'Hamro Bachat Samuha', now());
