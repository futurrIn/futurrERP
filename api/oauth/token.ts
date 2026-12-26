import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  generateOpaqueToken,
  getMcpResourceUrl,
  sha256Hex,
  verifyPkceS256
} from '../_lib/mcpAuth.js';
import { getServiceRoleClient } from '../_lib/supabaseAdmin.js';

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

/**
 * OAuth 2.1 Token Endpoint (authorization_code with strict S256 PKCE + rotating refresh_token).
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'invalid_request', error_description: 'Use POST.' });
  }

  const body = parseBody(req);
  const grantType = String(body.grant_type || '').trim();
  const adminClient = getServiceRoleClient();

  if (grantType === 'authorization_code') {
    const code = String(body.code || '').trim();
    const redirectUri = String(body.redirect_uri || '').trim();
    const clientId = String(body.client_id || '').trim();
    const codeVerifier = String(body.code_verifier || '').trim();
    const requestedResource = String(body.resource || '').trim();

    if (!code || !redirectUri || !clientId || !codeVerifier) {
      return res.status(400).json({
        error: 'invalid_request',
        error_description: 'code, redirect_uri, client_id, and code_verifier are required.'
      });
    }

    const codeHash = sha256Hex(code);

    // Atomically mark authorization code used (guarantees single-use even under concurrent replay)
    const { data: codeRow, error: codeErr } = await adminClient
      .from('mcp_oauth_codes')
      .update({ used_at: new Date().toISOString() })
      .eq('code_hash', codeHash)
      .is('used_at', null)
      .select('*')
      .maybeSingle();

    if (codeErr || !codeRow) {
      return res.status(400).json({
        error: 'invalid_grant',
        error_description: 'Authorization code is invalid or already used.'
      });
    }

    if (new Date(codeRow.expires_at).getTime() <= Date.now()) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code expired.' });
    }
    if (codeRow.client_id !== clientId || codeRow.redirect_uri !== redirectUri) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Client or redirect_uri mismatch.' });
    }
    if (!verifyPkceS256(codeVerifier, codeRow.code_challenge)) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE code_verifier verification failed.' });
    }

    const boundResource = requestedResource || codeRow.resource || getMcpResourceUrl(req);
    const accessToken = generateOpaqueToken(32);
    const refreshToken = generateOpaqueToken(32);

    const { error: insertErr } = await adminClient.from('mcp_oauth_tokens').insert([
      {
        access_token_hash: sha256Hex(accessToken),
        refresh_token_hash: sha256Hex(refreshToken),
        client_id: clientId,
        user_id: codeRow.user_id,
        scope: codeRow.scope,
        resource: boundResource,
        expires_at: new Date(Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString(),
        refresh_expires_at: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString()
      }
    ]);

    if (insertErr) {
      console.error('[oauth/token] Failed to issue token:', insertErr.message);
      return res.status(500).json({ error: 'server_error', error_description: 'Could not issue access token.' });
    }

    return res.status(200).json({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: codeRow.scope
    });
  }

  if (grantType === 'refresh_token') {
    const refreshToken = String(body.refresh_token || '').trim();
    const clientId = String(body.client_id || '').trim();

    if (!refreshToken) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'refresh_token is required.' });
    }

    const refreshHash = sha256Hex(refreshToken);

    // Atomically revoke the old token during rotation
    const { data: oldRow, error: revErr } = await adminClient
      .from('mcp_oauth_tokens')
      .update({ revoked_at: new Date().toISOString() })
      .eq('refresh_token_hash', refreshHash)
      .is('revoked_at', null)
      .select('*')
      .maybeSingle();

    if (revErr || !oldRow) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token is invalid or revoked.' });
    }
    if (clientId && oldRow.client_id !== clientId) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Client mismatch.' });
    }
    if (oldRow.refresh_expires_at && new Date(oldRow.refresh_expires_at).getTime() <= Date.now()) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token expired.' });
    }

    const newAccess = generateOpaqueToken(32);
    const newRefresh = generateOpaqueToken(32);

    const { error: insertErr } = await adminClient.from('mcp_oauth_tokens').insert([
      {
        access_token_hash: sha256Hex(newAccess),
        refresh_token_hash: sha256Hex(newRefresh),
        client_id: oldRow.client_id,
        user_id: oldRow.user_id,
        scope: oldRow.scope,
        resource: oldRow.resource,
        expires_at: new Date(Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString(),
        refresh_expires_at: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString()
      }
    ]);

    if (insertErr) {
      console.error('[oauth/token] Failed to rotate token:', insertErr.message);
      return res.status(500).json({ error: 'server_error', error_description: 'Could not rotate token.' });
    }

    return res.status(200).json({
      access_token: newAccess,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: newRefresh,
      scope: oldRow.scope
    });
  }

  return res.status(400).json({
    error: 'unsupported_grant_type',
    error_description: 'Only authorization_code and refresh_token are supported.'
  });
}
