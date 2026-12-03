-- Household financial events journal. A dated note linked to an existing record.
-- Saving an event does not change the linked loan, asset, or other record.

CREATE TABLE IF NOT EXISTS "financial_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "household_id" UUID NOT NULL,
  "event_date" TIMESTAMP(3) NOT NULL,
  "event_kind" TEXT NOT NULL,
  "title" TEXT,
  "entity_kind" TEXT NOT NULL,
  "entity_id" UUID NOT NULL,
  "amount" DECIMAL(15, 2),
  "currency" TEXT,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "financial_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "financial_events_household_id_event_date_idx"
  ON "financial_events" ("household_id", "event_date");

CREATE INDEX IF NOT EXISTS "financial_events_household_id_entity_kind_entity_id_idx"
  ON "financial_events" ("household_id", "entity_kind", "entity_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'financial_events_household_id_fkey'
  ) THEN
    ALTER TABLE "financial_events"
      ADD CONSTRAINT "financial_events_household_id_fkey"
      FOREIGN KEY ("household_id") REFERENCES "households"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
