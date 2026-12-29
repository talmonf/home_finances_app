-- Optional date of birth and gender on clinic clients.
-- Age at the start of hospitalization is calculated from date of birth and start_date; it is not stored.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'therapy_client_gender') THEN
    CREATE TYPE therapy_client_gender AS ENUM (
      'male',
      'female'
    );
  END IF;
END $$;

ALTER TABLE therapy_clients
  ADD COLUMN IF NOT EXISTS date_of_birth DATE NULL,
  ADD COLUMN IF NOT EXISTS gender therapy_client_gender NULL;
