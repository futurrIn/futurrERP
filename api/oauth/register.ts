import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { generateOpaqueToken, isAllowedRedirectUri } from '../_lib/mcpAuth.js';
import { getServiceRoleClient } from '../_lib/supabaseAdmin.js';

const RegisterSchema = z.object({
  client_name: z.string().max(120).optional(),
  redirect_uris: z.array(z.string().min(1)).min(1).max(10),
  token_endpoint_auth_method: z.string().optional().default('none'),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional()
});

/**
 * RFC 7591 OAuth 2.0 Dynamic Client Registration endpoint (public clients only, PKCE S256).
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'invalid_request', error_description: 'Use POST.' });
  }

  try {
    const raw = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
    const parsed = RegisterSchema.safeParse(raw);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'invalid_client_metadata',
        error_description: parsed.error.issues[0]?.message || 'Invalid client registration payload.'
      });
    }

    for (const uri of parsed.data.redirect_uris) {
      if (!isAllowedRedirectUri(uri)) {
        return res.status(400).json({
          error: 'invalid_redirect_uri',
          error_description: `Redirect URI not allowed: ${uri}. Must be HTTPS (or localhost/127.0.0.1 for development).`
        });
      }
    }

    const clientId = `mcp_${generateOpaqueToken(18)}`;
    const clientName = parsed.data.client_name?.trim() || 'MCP Client';
    const adminClient = getServiceRoleClient();

    const { error } = await adminClient.from('mcp_oauth_clients').insert([
      {
        client_id: clientId,
        client_name: clientName,
        redirect_uris: parsed.data.redirect_uris,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code']
      }
    ]);

    if (error) {
      console.error('[oauth/register] DB error:', error.message);
      return res.status(500).json({ error: 'server_error', error_description: 'Failed to register client.' });
    }

    return res.status(201).json({
      client_id: clientId,
      client_name: clientName,
      redirect_uris: parsed.data.redirect_uris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_id_issued_at: Math.floor(Date.now() / 1000)
    });
  } catch (err: any) {
    console.error('[oauth/register] Error:', err?.message || err);
    return res.status(400).json({ error: 'invalid_request', error_description: 'Malformed JSON body.' });
  }
}
