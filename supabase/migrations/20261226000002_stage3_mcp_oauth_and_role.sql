-- =====================================================================================
-- FUTURR ERP - STAGE 3: REMOTE MCP SERVER, OAUTH 2.1, AUDIT LOGS & LEAST-PRIVILEGE ROLE
-- =====================================================================================
-- Adds OAuth 2.1 tables, idempotency tracking, MCP audit logs, and a dedicated
-- least-privilege PostgreSQL role (mcp_quotation_role) with NO delete, NO SQL, NO
-- payments/expenses/liabilities/vendors/bank-settings/invoices mutation privileges.
-- Does NOT modify or delete any existing business records.
-- =====================================================================================

-- 1. OAuth 2.1 Dynamic Client Registration (RFC 7591)
CREATE TABLE IF NOT EXISTS public.mcp_oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_name TEXT,
  redirect_uris TEXT[] NOT NULL,
  token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
  grant_types TEXT[] NOT NULL DEFAULT ARRAY['authorization_code', 'refresh_token'],
  response_types TEXT[] NOT NULL DEFAULT ARRAY['code'],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. OAuth 2.1 Authorization Codes (single-use, short-lived, PKCE S256 required)
CREATE TABLE IF NOT EXISTS public.mcp_oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES public.mcp_oauth_clients(client_id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'mcp:quotations',
  code_challenge TEXT NOT NULL,
  code_challenge_method TEXT NOT NULL CHECK (code_challenge_method = 'S256'),
  resource TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. OAuth 2.1 Access & Refresh Tokens (stored strictly as SHA-256 hashes)
CREATE TABLE IF NOT EXISTS public.mcp_oauth_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  access_token_hash TEXT UNIQUE NOT NULL,
  refresh_token_hash TEXT UNIQUE,
  client_id TEXT NOT NULL REFERENCES public.mcp_oauth_clients(client_id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'mcp:quotations',
  resource TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  refresh_expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS mcp_oauth_tokens_user_idx ON public.mcp_oauth_tokens(user_id);

-- 4. Idempotency keys for create_quotation retries (prevents duplicate quotations)
CREATE TABLE IF NOT EXISTS public.mcp_idempotency_keys (
  idempotency_key TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  quotation_id BIGINT NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, idempotency_key)
);

-- 5. MCP Audit Log (time, user, tool, quotation id, success/failure — NO bank details)
CREATE TABLE IF NOT EXISTS public.mcp_audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_id UUID,
  user_email TEXT,
  tool_name TEXT NOT NULL,
  quotation_id BIGINT,
  success BOOLEAN NOT NULL,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS mcp_audit_logs_created_idx ON public.mcp_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS mcp_audit_logs_quotation_idx ON public.mcp_audit_logs(quotation_id);

-- 6. Enable RLS on all new MCP tables (strictly server-only; no anon/authenticated access)
ALTER TABLE public.mcp_oauth_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_audit_logs ENABLE ROW LEVEL SECURITY;

-- Admins can read audit logs from the dashboard/SQL if needed; nobody else can mutate them
DROP POLICY IF EXISTS "Admin read mcp audit logs" ON public.mcp_audit_logs;
CREATE POLICY "Admin read mcp audit logs"
  ON public.mcp_audit_logs
  FOR SELECT
  TO authenticated
  USING (public.get_my_role() = 'Admin');

-- 7. Dedicated least-privilege PostgreSQL role for quotation MCP operations
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_quotation_role') THEN
    CREATE ROLE mcp_quotation_role NOLOGIN NOINHERIT;
  END IF;
END;
$$;

-- Restrictive grants: ONLY what the 7 quotation MCP tools require (NO DELETE, NO SQL, NO payments/expenses/vendors/bank writes)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM mcp_quotation_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM mcp_quotation_role;
GRANT USAGE ON SCHEMA public TO mcp_quotation_role;

GRANT SELECT, INSERT, UPDATE ON TABLE public.customers TO mcp_quotation_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.sales TO mcp_quotation_role;
GRANT SELECT (id, role, is_active, "fullName", email) ON TABLE public.profiles TO mcp_quotation_role;
GRANT SELECT (id, "companyName", "companyAddress", tagline, logo, signature, bank_name, bank_account, bank_ifsc, bank_upi, bank_accounts, doc_defaults) ON TABLE public.settings TO mcp_quotation_role;
GRANT SELECT, INSERT ON TABLE public.mcp_idempotency_keys TO mcp_quotation_role;
GRANT SELECT, INSERT ON TABLE public.mcp_audit_logs TO mcp_quotation_role;
GRANT USAGE, SELECT ON SEQUENCE public.quotation_number_seq TO mcp_quotation_role;
GRANT USAGE, SELECT ON SEQUENCE public.sales_id_seq TO mcp_quotation_role;
GRANT USAGE, SELECT ON SEQUENCE public.mcp_audit_logs_id_seq TO mcp_quotation_role;
GRANT EXECUTE ON FUNCTION public.next_document_number(TEXT) TO mcp_quotation_role;
