-- Optional age in years at the start of hospitalization.
-- Used when the full date of birth is not available; otherwise age can be calculated from date of birth and start_date.

ALTER TABLE therapy_clients
  ADD COLUMN IF NOT EXISTS age_at_start INTEGER NULL;
