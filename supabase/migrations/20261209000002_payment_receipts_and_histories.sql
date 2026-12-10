-- =====================================================================================
-- FUTURR ERP - PAYMENT RECEIPT METADATA & PAYMENT DATE MIGRATION
-- =====================================================================================

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS "payment_date" DATE DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS "receipt_metadata" JSONB DEFAULT '{}'::jsonb;

-- Backfill payment_date from created_at for historical payments
UPDATE payments
SET "payment_date" = ("created_at" AT TIME ZONE 'UTC')::date
WHERE "payment_date" IS NULL;

-- Ensure customers has dynamic_fields and customer_type columns
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS "customer_type" TEXT DEFAULT 'Individual',
  ADD COLUMN IF NOT EXISTS "dynamic_fields" JSONB DEFAULT '{}'::jsonb;
