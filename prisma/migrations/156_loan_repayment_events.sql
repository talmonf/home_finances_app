-- Link each loan repayment to the journal event that records it.
-- Existing repayments are recorded as a partial repayment event.

ALTER TABLE "loan_repayments"
  ADD COLUMN IF NOT EXISTS "financial_event_id" UUID;

DO $$
DECLARE
  rec RECORD;
  new_id UUID;
BEGIN
  FOR rec IN
    SELECT r.id, r.household_id, r.loan_id, r.paid_on, r.amount, r.note, l.currency
    FROM "loan_repayments" r
    JOIN "loans" l ON l.id = r.loan_id
    WHERE r.financial_event_id IS NULL
  LOOP
    new_id := gen_random_uuid();
    INSERT INTO "financial_events" (
      "id",
      "household_id",
      "event_date",
      "event_kind",
      "title",
      "entity_kind",
      "entity_id",
      "amount",
      "currency",
      "notes",
      "created_at",
      "updated_at"
    ) VALUES (
      new_id,
      rec.household_id,
      rec.paid_on,
      'loan_repaid_partial',
      NULL,
      'loan',
      rec.loan_id,
      rec.amount,
      rec.currency,
      rec.note,
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    );
    UPDATE "loan_repayments"
      SET "financial_event_id" = new_id
      WHERE "id" = rec.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "loan_repayments_financial_event_id_key"
  ON "loan_repayments" ("financial_event_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'loan_repayments_financial_event_id_fkey'
  ) THEN
    ALTER TABLE "loan_repayments"
      ADD CONSTRAINT "loan_repayments_financial_event_id_fkey"
      FOREIGN KEY ("financial_event_id") REFERENCES "financial_events"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
