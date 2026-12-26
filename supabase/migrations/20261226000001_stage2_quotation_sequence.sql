-- =====================================================================================
-- FUTURR ERP - STAGE 2: ATOMIC QUOTATION NUMBER SEQUENCE & UNIQUE CONSTRAINT
-- =====================================================================================
-- Replaces random 3-digit quotation numbers (100-999) with a true PostgreSQL SEQUENCE
-- and a UNIQUE partial index so concurrent saves can NEVER collide.
-- Does NOT modify, rename, or delete any existing records.
--
-- Proposed starting number: QUO-FUT-1001 (or max existing QUO-FUT-<n> + 1 if higher).
-- Before running in production, inspect existing numbers with:
--   SELECT id, project_name, dynamic_fields->>'documentNumber' AS doc_number, status
--   FROM public.sales
--   WHERE status = 'Quotation' OR dynamic_fields->>'mode' = 'quotation' OR project_name LIKE 'QUO-%'
--   ORDER BY id DESC;
-- And check for any pre-existing duplicates:
--   SELECT project_name, COUNT(*) FROM public.sales
--   WHERE status = 'Quotation' AND project_name IS NOT NULL AND project_name <> ''
--   GROUP BY project_name HAVING COUNT(*) > 1;
-- =====================================================================================

-- 1. Real PostgreSQL sequence for atomic, lock-free quotation numbering
CREATE SEQUENCE IF NOT EXISTS public.quotation_number_seq
  AS BIGINT
  INCREMENT BY 1
  MINVALUE 1
  NO MAXVALUE
  CACHE 1;

-- 2. Initialize sequence safely above ALL existing QUO-FUT-<n> numbers AND above 1000
--    (old random numbers were strictly 3-digit: 100..999). Existing rows are untouched.
DO $$
DECLARE
  v_max_sales BIGINT := 0;
  v_max_seq_table BIGINT := 0;
  v_start BIGINT;
BEGIN
  SELECT COALESCE(MAX(num), 0) INTO v_max_sales
  FROM (
    SELECT NULLIF(substring(project_name FROM '^QUO-FUT-(\d+)$'), '')::BIGINT AS num
    FROM public.sales
    WHERE project_name ~ '^QUO-FUT-\d+$'
    UNION ALL
    SELECT NULLIF(substring(dynamic_fields->>'documentNumber' FROM '^QUO-FUT-(\d+)$'), '')::BIGINT AS num
    FROM public.sales
    WHERE (dynamic_fields->>'documentNumber') ~ '^QUO-FUT-\d+$'
  ) existing_nums;

  IF to_regclass('public.document_sequences') IS NOT NULL THEN
    SELECT COALESCE(last_number, 0) INTO v_max_seq_table
    FROM public.document_sequences
    WHERE mode = 'quotation';
  END IF;

  -- Starting nextval will be v_start (is_called = false), minimum QUO-FUT-1001
  v_start := GREATEST(v_max_sales, v_max_seq_table, 1000) + 1;
  PERFORM setval('public.quotation_number_seq', v_start, false);

  IF to_regclass('public.document_sequences') IS NOT NULL THEN
    INSERT INTO public.document_sequences (mode, prefix, last_number)
    VALUES ('quotation', 'QUO-FUT', v_start - 1)
    ON CONFLICT (mode) DO UPDATE SET last_number = GREATEST(public.document_sequences.last_number, v_start - 1);
  END IF;
END;
$$;

-- 3. Unique partial index so two concurrent quotation saves can never share a number
CREATE UNIQUE INDEX IF NOT EXISTS sales_unique_quotation_number_idx
  ON public.sales (project_name)
  WHERE (status = 'Quotation' AND project_name IS NOT NULL AND project_name <> '');

-- 4. Harden next_document_number(p_mode) to use quotation_number_seq for quotations
--    and enforce Admin/Accountant role (or service_role / postgres).
CREATE OR REPLACE FUNCTION public.next_document_number(p_mode TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prefix TEXT;
  v_next BIGINT;
  v_mode TEXT;
  v_role TEXT;
BEGIN
  -- Allow server service_role / direct DB admin; restrict authenticated users to Admin/Accountant
  IF current_user NOT IN ('postgres', 'supabase_admin') AND auth.role() <> 'service_role' THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Authentication required to allocate document numbers.' USING ERRCODE = '42501';
    END IF;
    v_role := public.get_my_role();
    IF v_role NOT IN ('Admin', 'Accountant') THEN
      RAISE EXCEPTION 'Insufficient role (%) to allocate document numbers.', COALESCE(v_role, 'none') USING ERRCODE = '42501';
    END IF;
  END IF;

  v_mode := CASE
    WHEN p_mode IN ('quotation', 'invoice', 'receipt') THEN p_mode
    ELSE 'invoice'
  END;

  IF v_mode = 'quotation' THEN
    v_next := nextval('public.quotation_number_seq');
    UPDATE public.document_sequences
    SET last_number = GREATEST(last_number, v_next)
    WHERE mode = 'quotation';
    RETURN 'QUO-FUT-' || LPAD(v_next::TEXT, 4, '0');
  END IF;

  UPDATE public.document_sequences
  SET last_number = last_number + 1
  WHERE mode = v_mode
  RETURNING prefix, last_number INTO v_prefix, v_next;

  IF NOT FOUND THEN
    v_prefix := CASE WHEN v_mode = 'receipt' THEN 'REC-FUT' ELSE 'INV-FUT' END;
    INSERT INTO public.document_sequences (mode, prefix, last_number)
    VALUES (v_mode, v_prefix, 1001)
    ON CONFLICT (mode) DO UPDATE SET last_number = public.document_sequences.last_number + 1
    RETURNING prefix, last_number INTO v_prefix, v_next;
  END IF;

  RETURN v_prefix || '-' || LPAD(v_next::TEXT, 4, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.next_document_number(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_document_number(TEXT) TO authenticated, service_role;

-- 5. Auto-assign sequential number on direct INSERT of a new Quotation with blank/AUTO number
CREATE OR REPLACE FUNCTION public.assign_quotation_number_if_missing()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc_num TEXT;
BEGIN
  IF NEW.status = 'Quotation' AND (NEW.project_name IS NULL OR btrim(NEW.project_name) = '' OR upper(btrim(NEW.project_name)) = 'AUTO') THEN
    v_doc_num := 'QUO-FUT-' || LPAD(nextval('public.quotation_number_seq')::TEXT, 4, '0');
    NEW.project_name := v_doc_num;
    NEW.dynamic_fields := jsonb_set(
      COALESCE(NEW.dynamic_fields, '{}'::jsonb),
      '{documentNumber}',
      to_jsonb(v_doc_num),
      true
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_quotation_number ON public.sales;
CREATE TRIGGER trg_assign_quotation_number
  BEFORE INSERT ON public.sales
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_quotation_number_if_missing();

-- Ensure sequence itself is not directly writable by anon
REVOKE ALL ON SEQUENCE public.quotation_number_seq FROM PUBLIC, anon;
