-- Loans: optional attached document and the date printed on that document.

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "document_date" TIMESTAMP(3);

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "document_file_name" TEXT;

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "document_mime_type" TEXT;

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "document_storage_bucket" TEXT;

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "document_storage_key" TEXT;

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "document_storage_url" TEXT;

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "document_uploaded_at" TIMESTAMP(3);
