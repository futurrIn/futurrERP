-- =====================================================================================
-- FUTURR ERP - STAGE 1: SERVER-SIDE PDF STORAGE & METADATA
-- =====================================================================================
-- Creates a PRIVATE Supabase Storage bucket named 'documents' and adds PDF tracking
-- columns to public.sales. Does NOT modify or delete any existing records.
-- =====================================================================================

-- 1. Add PDF metadata columns to sales (quotations & invoices)
ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS "pdf_path" TEXT,
  ADD COLUMN IF NOT EXISTS "pdf_version" INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "pdf_generated_at" TIMESTAMP WITH TIME ZONE;

-- 2. Create PRIVATE 'documents' storage bucket (idempotent)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'documents',
  'documents',
  false,
  10485760, -- 10 MiB max per PDF
  ARRAY['application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['application/pdf'];

-- 3. Storage RLS policies for private 'documents' bucket
-- Only authenticated users with Admin or Accountant role can read/create signed links
-- for quotation PDFs. Direct public/anon access is completely blocked.
-- Server-side uploads use the service_role key (which bypasses RLS).
DROP POLICY IF EXISTS "Documents read by authorized roles" ON storage.objects;
CREATE POLICY "Documents read by authorized roles"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'documents'
    AND public.get_my_role() IN ('Admin', 'Accountant')
  );

-- Note: No INSERT/UPDATE/DELETE policies are granted to authenticated or anon roles
-- so clients cannot overwrite or delete stored PDF versions directly.
-- All PDF writes happen strictly on the server via service_role.
