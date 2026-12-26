import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getServiceRoleClient } from './supabaseAdmin.js';

export const MCP_SCOPE = 'mcp:quotations';
export const ACCESS_TOKEN_TTL_SECONDS = 3600; // 1 hour
export const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
export const AUTH_CODE_TTL_SECONDS = 300; // 5 minutes
export const ALLOWED_MCP_ROLES = new Set(['Admin', 'Accountant', 'MCP_Quotations']);

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function sha256Base64Url(value: string): string {
  return crypto.createHash('sha256').update(value, 'ascii').digest('base64url');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies PKCE S256 strictly using constant-time comparison.
 */
export function verifyPkceS256(codeVerifier: string, expectedChallenge: string): boolean {
  if (!codeVerifier || codeVerifier.length < 43 || codeVerifier.length > 128) return false;
  if (!/^[A-Za-z0-9\-._~]+$/.test(codeVerifier)) return false;
  const computed = sha256Base64Url(codeVerifier);
  return timingSafeEqualStr(computed, expectedChallenge);
}

export function getPublicBaseUrl(req: VercelRequest): string {
  if (process.env.MCP_PUBLIC_BASE_URL) {
    return process.env.MCP_PUBLIC_BASE_URL.replace(/\/+$/, '');
  }
  const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000') as string;
  const host = hostHeader.split(',')[0].trim();
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
  const protoHeader = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  const proto = isLocal ? (protoHeader || 'http') : 'https';
  return `${proto}://${host}`;
}

export function getMcpResourceUrl(req: VercelRequest): string {
  return `${getPublicBaseUrl(req)}/api/mcp`;
}

export function isAllowedRedirectUri(uri: string): boolean {
  if (!uri || typeof uri !== 'string') return false;
  if (uri.includes('#')) return false;
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }
  if (parsed.protocol === 'https:') {
    return Boolean(parsed.hostname) && !parsed.hostname.includes('*');
  }
  if (parsed.protocol === 'http:') {
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  }
  return false;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface McpAuthContext {
  userId: string;
  userEmail: string;
  userName: string;
  role: string;
  clientId: string;
  scope: string;
  baseUrl: string;
  adminClient: SupabaseClient;
}

export function sendMcpUnauthorized(req: VercelRequest, res: VercelResponse, message = 'Authentication required') {
  const baseUrl = getPublicBaseUrl(req);
  res.setHeader(
    'WWW-Authenticate',
    `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource", scope="${MCP_SCOPE}"`
  );
  res.setHeader('Cache-Control', 'no-store');
  return res.status(401).json({
    error: 'unauthorized',
    error_description: message
  });
}

/**
 * Authenticates an MCP request via OAuth 2.1 Bearer access token.
 * Rejects missing, expired, revoked, wrong-audience, inactive, or unauthorized-role tokens.
 * Never reads tokens from URL query parameters.
 */
export async function authenticateMcpRequest(req: VercelRequest): Promise<McpAuthContext | null> {
  const header = (req.headers.authorization || req.headers.Authorization) as string | undefined;
  if (!header || typeof header !== 'string') return null;

  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  const rawToken = match[1].trim();
  if (!rawToken || rawToken.length < 20) return null;

  const tokenHash = sha256Hex(rawToken);
  const adminClient = getServiceRoleClient();

  const { data: tokenRow, error: tokenErr } = await adminClient
    .from('mcp_oauth_tokens')
    .select('id, user_id, client_id, scope, resource, expires_at, revoked_at')
    .eq('access_token_hash', tokenHash)
    .maybeSingle();

  if (tokenErr || !tokenRow) return null;
  if (tokenRow.revoked_at) return null;
  if (new Date(tokenRow.expires_at).getTime() <= Date.now()) return null;

  // Audience/Resource Indicator check (RFC 8707)
  if (tokenRow.resource) {
    const expectedResource = getMcpResourceUrl(req).replace(/\/+$/, '');
    const boundResource = String(tokenRow.resource).replace(/\/+$/, '');
    if (boundResource !== expectedResource) {
      return null;
    }
  }

  const { data: profile, error: profErr } = await adminClient
    .from('profiles')
    .select('role, is_active, email, "fullName"')
    .eq('id', tokenRow.user_id)
    .maybeSingle();

  if (profErr || !profile) return null;
  if (profile.is_active === false) return null;
  if (!ALLOWED_MCP_ROLES.has(profile.role)) return null;

  return {
    userId: tokenRow.user_id,
    userEmail: profile.email || '',
    userName: profile.fullName || profile.email || 'Unknown',
    role: profile.role,
    clientId: tokenRow.client_id,
    scope: tokenRow.scope,
    baseUrl: getPublicBaseUrl(req),
    adminClient
  };
}
