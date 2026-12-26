-- =====================================================================================
-- FUTURR ERP - SWITCH QUOTATION PDF STORAGE FROM SUPABASE BUCKET TO GOOGLE DRIVE
-- =====================================================================================
-- Adds pdf_drive_file_id to public.sales and removes the Supabase 'documents' bucket
-- policy (and bucket row if empty). Does NOT modify or delete any existing sales rows.
-- =====================================================================================

-- 1. Track the current Google Drive file ID for safe replace + move-old-to-trash flow
ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS "pdf_drive_file_id" TEXT;

-- 2. Remove the Supabase Storage policy created in Stage 1
DROP POLICY IF EXISTS "Documents read by authorized roles" ON storage.objects;

-- Note: Supabase blocks direct SQL deletes on storage.buckets via storage.protect_delete().
-- Delete the empty 'documents' bucket manually in Supabase Dashboard → Storage (or via Storage API).
