-- Loans: lender page link, collection type and linked product, plus balance updates and repayments.

DO $$
BEGIN
  CREATE TYPE "loan_repayment_type" AS ENUM ('regular', 'interest_only', 'balloon');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "loan_page_url" TEXT;

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "repayment_type" "loan_repayment_type";

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "term_months" INTEGER;

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "linked_product_name" TEXT;

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "linked_product_number" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'loans_term_months_check'
  ) THEN
    ALTER TABLE "loans"
      ADD CONSTRAINT "loans_term_months_check"
      CHECK ("term_months" IS NULL OR ("term_months" >= 1 AND "term_months" <= 600));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "loan_balance_updates" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "household_id" UUID NOT NULL,
  "loan_id" UUID NOT NULL,
  "as_of_date" TIMESTAMP(3) NOT NULL,
  "balance_amount" DECIMAL(15, 2) NOT NULL,
  "note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "loan_balance_updates_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "loan_balance_updates_loan_id_as_of_date_idx"
  ON "loan_balance_updates" ("loan_id", "as_of_date");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'loan_balance_updates_household_id_fkey'
  ) THEN
    ALTER TABLE "loan_balance_updates"
      ADD CONSTRAINT "loan_balance_updates_household_id_fkey"
      FOREIGN KEY ("household_id") REFERENCES "households"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'loan_balance_updates_loan_id_fkey'
  ) THEN
    ALTER TABLE "loan_balance_updates"
      ADD CONSTRAINT "loan_balance_updates_loan_id_fkey"
      FOREIGN KEY ("loan_id") REFERENCES "loans"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "loan_repayments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "household_id" UUID NOT NULL,
  "loan_id" UUID NOT NULL,
  "paid_on" TIMESTAMP(3) NOT NULL,
  "amount" DECIMAL(15, 2) NOT NULL,
  "note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "loan_repayments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "loan_repayments_loan_id_paid_on_idx"
  ON "loan_repayments" ("loan_id", "paid_on");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'loan_repayments_household_id_fkey'
  ) THEN
    ALTER TABLE "loan_repayments"
      ADD CONSTRAINT "loan_repayments_household_id_fkey"
      FOREIGN KEY ("household_id") REFERENCES "households"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'loan_repayments_loan_id_fkey'
  ) THEN
    ALTER TABLE "loan_repayments"
      ADD CONSTRAINT "loan_repayments_loan_id_fkey"
      FOREIGN KEY ("loan_id") REFERENCES "loans"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
