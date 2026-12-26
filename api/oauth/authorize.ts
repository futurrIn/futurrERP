import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import {
  ALLOWED_MCP_ROLES,
  AUTH_CODE_TTL_SECONDS,
  MCP_SCOPE,
  escapeHtml,
  generateOpaqueToken,
  getMcpResourceUrl,
  getPublicBaseUrl,
  sha256Hex
} from '../_lib/mcpAuth.js';
import { getServiceRoleClient, getSupabaseAnonKey, getSupabaseUrl } from '../_lib/supabaseAdmin.js';

function parseBody(req: VercelRequest): Record<string, string> {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    const ct = String(req.headers['content-type'] || '');
    if (ct.includes('application/x-www-form-urlencoded')) {
      return Object.fromEntries(new URLSearchParams(req.body).entries());
    }
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return req.body as Record<string, string>;
}

function renderAuthPage(params: {
  clientName: string;
  clientId: string;
  redirectUri: string;
  state: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  errorMessage?: string;
}): string {
  const errBanner = params.errorMessage
    ? `<div style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:10px 12px;border-radius:10px;font-size:13px;margin-bottom:16px;">${escapeHtml(params.errorMessage)}</div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Authorize ${escapeHtml(params.clientName)} — Futurr ERP</title>
  <style>
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; background:linear-gradient(135deg,#180928 0%,#2b0c57 55%,#151030 100%); padding:20px; color:#0f172a; }
    .card { background:#fff; width:100%; max-width:420px; border-radius:20px; padding:28px; box-shadow:0 24px 60px rgba(0,0,0,.35); }
    .badge { display:inline-block; background:#f3e8ff; color:#6d28d9; font-weight:800; font-size:11px; text-transform:uppercase; letter-spacing:.06em; padding:4px 10px; border-radius:999px; margin-bottom:12px; }
    h1 { font-size:20px; margin:0 0 6px; }
    .sub { font-size:13px; color:#475569; margin:0 0 18px; line-height:1.45; }
    .perms { background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px; padding:12px 14px; margin-bottom:18px; font-size:12.5px; color:#334155; }
    .perms ul { margin:6px 0 0; padding-left:18px; }
    .perms li { margin:3px 0; }
    label { display:block; font-size:12px; font-weight:700; color:#334155; margin-bottom:5px; }
    input[type=email], input[type=password] { width:100%; padding:10px 12px; border:1px solid #cbd5e1; border-radius:10px; font-size:14px; margin-bottom:14px; outline:none; }
    input:focus { border-color:#7c3aed; box-shadow:0 0 0 3px rgba(124,58,237,.15); }
    button { width:100%; padding:12px; border:0; border-radius:12px; background:#7c3aed; color:#fff; font-weight:700; font-size:14px; cursor:pointer; }
    button:hover { background:#6d28d9; }
    .note { margin-top:12px; font-size:11.5px; color:#64748b; text-align:center; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">Futurr ERP • Quotation MCP</div>
    <h1>Connect ${escapeHtml(params.clientName)}</h1>
    <p class="sub">Sign in with your Futurr ERP account to authorize quotation access via OAuth 2.1 (PKCE).</p>
    ${errBanner}
    <div class="perms">
      <strong>This connector will be allowed to:</strong>
      <ul>
        <li>Search and create customers</li>
        <li>List, view, create, and update quotations (not converted invoices)</li>
        <li>Download quotation PDFs</li>
      </ul>
      <div style="margin-top:6px;color:#64748b;">It cannot delete records, run SQL, or access payments, expenses, vendors, or bank settings.</div>
    </div>
    <form method="POST" action="/api/oauth/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
      <input type="hidden" name="resource" value="${escapeHtml(params.resource)}" />
      <label for="email">Work Email</label>
      <input id="email" name="email" type="email" required autocomplete="username" placeholder="you@futurr.in" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required autocomplete="current-password" placeholder="••••••••" />
      <button type="submit">Sign In &amp; Authorize</button>
    </form>
    <p class="note">Only active Admin, Accountant, or MCP_Quotations accounts can authorize.</p>
  </div>
</body>
</html>`;
}

/**
 * OAuth 2.1 Authorization Endpoint (RFC 6749 + PKCE S256 + RFC 8707 + RFC 9207).
 * Authenticates the user directly against Supabase Auth and verifies role before issuing a single-use code.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).send('Method not allowed');
  }

  const input = req.method === 'POST' ? parseBody(req) : (req.query as Record<string, string>);
  const clientId = String(input.client_id || '').trim();
  const redirectUri = String(input.redirect_uri || '').trim();
  const state = String(input.state || '');
  const scope = String(input.scope || MCP_SCOPE).trim() || MCP_SCOPE;
  const codeChallenge = String(input.code_challenge || '').trim();
  const codeChallengeMethod = String(input.code_challenge_method || '').trim();
  const responseType = req.method === 'GET' ? String(input.response_type || '') : 'code';
  const resource = String(input.resource || getMcpResourceUrl(req)).trim();

  if (responseType !== 'code') {
    return res.status(400).send('Unsupported response_type. Only "code" is supported.');
  }
  if (!clientId || !redirectUri) {
    return res.status(400).send('Missing required client_id or redirect_uri.');
  }
  if (!codeChallenge || codeChallengeMethod !== 'S256') {
    return res.status(400).send('PKCE S256 (code_challenge and code_challenge_method=S256) is required.');
  }

  const adminClient = getServiceRoleClient();
  const { data: client, error: clientErr } = await adminClient
    .from('mcp_oauth_clients')
    .select('client_id, client_name, redirect_uris')
    .eq('client_id', clientId)
    .maybeSingle();

  if (clientErr || !client) {
    return res.status(400).send('Unknown client_id.');
  }
  if (!Array.isArray(client.redirect_uris) || !client.redirect_uris.includes(redirectUri)) {
    return res.status(400).send('Invalid redirect_uri for this client.');
  }

  const pageBase = {
    clientName: client.client_name || 'MCP Client',
    clientId,
    redirectUri,
    state,
    scope,
    codeChallenge,
    codeChallengeMethod,
    resource
  };

  if (req.method === 'GET') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(renderAuthPage(pageBase));
  }

  // POST: Authenticate with Supabase Auth
  const email = String(input.email || '').trim();
  const password = String(input.password || '');

  if (!email || !password) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(400).send(renderAuthPage({ ...pageBase, errorMessage: 'Email and password are required.' }));
  }

  const authClient = createClient(getSupabaseUrl(), getSupabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { data: signInData, error: signInErr } = await authClient.auth.signInWithPassword({ email, password });
  if (signInErr || !signInData?.user) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(401).send(renderAuthPage({ ...pageBase, errorMessage: 'Invalid email or password.' }));
  }

  const { data: profile, error: profErr } = await adminClient
    .from('profiles')
    .select('role, is_active')
    .eq('id', signInData.user.id)
    .maybeSingle();

  if (profErr || !profile || profile.is_active === false) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(403).send(renderAuthPage({ ...pageBase, errorMessage: 'This account is inactive or missing a profile.' }));
  }

  if (!ALLOWED_MCP_ROLES.has(profile.role)) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res
      .status(403)
      .send(renderAuthPage({ ...pageBase, errorMessage: `Role "${profile.role}" is not permitted to connect via MCP.` }));
  }

  // Issue single-use SHA-256 hashed authorization code (5 min TTL)
  const rawCode = generateOpaqueToken(32);
  const codeHash = sha256Hex(rawCode);
  const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1000).toISOString();

  const { error: codeErr } = await adminClient.from('mcp_oauth_codes').insert([
    {
      code_hash: codeHash,
      client_id: clientId,
      user_id: signInData.user.id,
      redirect_uri: redirectUri,
      scope,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      resource: resource || getMcpResourceUrl(req),
      expires_at: expiresAt
    }
  ]);

  if (codeErr) {
    console.error('[oauth/authorize] Failed to store code:', codeErr.message);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(500).send(renderAuthPage({ ...pageBase, errorMessage: 'Could not issue authorization code. Try again.' }));
  }

  // Redirect back to client with code, state, and iss (RFC 9207)
  const redirectTarget = new URL(redirectUri);
  redirectTarget.searchParams.set('code', rawCode);
  if (state) redirectTarget.searchParams.set('state', state);
  redirectTarget.searchParams.set('iss', getPublicBaseUrl(req));

  res.setHeader('Location', redirectTarget.toString());
  return res.status(302).end();
}
