import type { VercelRequest, VercelResponse } from '@vercel/node';
import { MCP_SCOPE, getPublicBaseUrl } from '../_lib/mcpAuth.js';

/**
 * RFC 8414 OAuth 2.0 Authorization Server Metadata endpoint.
 * Advertises authorization, token, and dynamic client registration endpoints with mandatory S256 PKCE.
 */
export default function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const baseUrl = getPublicBaseUrl(req);

  return res.status(200).json({
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/api/oauth/authorize`,
    token_endpoint: `${baseUrl}/api/oauth/token`,
    registration_endpoint: `${baseUrl}/api/oauth/register`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: [MCP_SCOPE],
    authorization_response_iss_parameter_supported: true
  });
}
