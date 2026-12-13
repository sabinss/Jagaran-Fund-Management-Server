-- Record how each member paid at a meeting (cash in hand vs online / bank).
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'ONLINE');

-- Existing rows were all counted as cash, so CASH is the correct backfill.
ALTER TABLE "meeting_collections"
  ADD COLUMN "payment_method" "PaymentMethod" NOT NULL DEFAULT 'CASH';
