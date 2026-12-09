-- =====================================================================================
-- FUTURR ERP - ACCOUNTING & FINANCIAL LOGIC FIXES MIGRATION
-- =====================================================================================

-- 1. Align settings table with Settings.tsx & DocumentStudio.tsx fields
ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS "tagline" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "monthlyBudget" FLOAT8 DEFAULT 500000,
  ADD COLUMN IF NOT EXISTS "bank_name" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "bank_account" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "bank_ifsc" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "bank_upi" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "bank_accounts" JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "doc_defaults" JSONB DEFAULT '{}'::jsonb;

-- 2. Sequential document numbering table & atomic RPC
CREATE TABLE IF NOT EXISTS document_sequences (
  "mode" TEXT PRIMARY KEY, -- 'quotation', 'invoice', 'receipt'
  "prefix" TEXT NOT NULL,
  "last_number" BIGINT NOT NULL DEFAULT 100
);

INSERT INTO document_sequences ("mode", "prefix", "last_number")
VALUES
  ('quotation', 'QUO-FUT', 100),
  ('invoice', 'INV-FUT', 100),
  ('receipt', 'REC-FUT', 100)
ON CONFLICT ("mode") DO NOTHING;

ALTER TABLE document_sequences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users read sequences" ON document_sequences;
CREATE POLICY "Authenticated users read sequences" ON document_sequences
  FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Admin/Accountant manage sequences" ON document_sequences;
CREATE POLICY "Admin/Accountant manage sequences" ON document_sequences
  FOR ALL USING (get_my_role() IN ('Admin', 'Accountant'));

CREATE OR REPLACE FUNCTION next_document_number(p_mode TEXT)
RETURNS TEXT AS $$
DECLARE
  v_prefix TEXT;
  v_next BIGINT;
  v_mode TEXT;
BEGIN
  v_mode := CASE
    WHEN p_mode IN ('quotation', 'invoice', 'receipt') THEN p_mode
    ELSE 'invoice'
  END;

  UPDATE document_sequences
  SET last_number = last_number + 1
  WHERE mode = v_mode
  RETURNING prefix, last_number INTO v_prefix, v_next;

  IF NOT FOUND THEN
    v_prefix := CASE
      WHEN v_mode = 'quotation' THEN 'QUO-FUT'
      WHEN v_mode = 'receipt' THEN 'REC-FUT'
      ELSE 'INV-FUT'
    END;
    INSERT INTO document_sequences (mode, prefix, last_number)
    VALUES (v_mode, v_prefix, 101)
    ON CONFLICT (mode) DO UPDATE SET last_number = document_sequences.last_number + 1
    RETURNING prefix, last_number INTO v_prefix, v_next;
  END IF;

  RETURN v_prefix || '-' || LPAD(v_next::TEXT, 4, '0');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 3. Enhance liabilities table for settlement & operating vs loan repayment tracking
ALTER TABLE liabilities
  ADD COLUMN IF NOT EXISTS "paid_date" DATE,
  ADD COLUMN IF NOT EXISTS "payment_method" TEXT,
  ADD COLUMN IF NOT EXISTS "transaction_id" TEXT,
  ADD COLUMN IF NOT EXISTS "vendor_name" TEXT,
  ADD COLUMN IF NOT EXISTS "bill_number" TEXT,
  ADD COLUMN IF NOT EXISTS "gst_amount" FLOAT8 DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "is_loan_repayment" BOOLEAN DEFAULT false;

-- Backfill is_loan_repayment for existing loan repayment rows
UPDATE liabilities
SET "is_loan_repayment" = true
WHERE "category" = 'Loan Repayments' AND ("is_loan_repayment" IS NULL OR "is_loan_repayment" = false);

-- Backfill paid_date for already-paid liabilities if missing
UPDATE liabilities
SET "paid_date" = COALESCE("updated_at"::date, "due_date")
WHERE "status" = 'Paid' AND "paid_date" IS NULL;

-- 4. Track advance write-offs explicitly so cash balance stays accurate
ALTER TABLE employee_advances
  ADD COLUMN IF NOT EXISTS "written_off_amount" FLOAT8 DEFAULT 0;
