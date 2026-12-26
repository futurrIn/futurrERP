import type { VercelRequest, VercelResponse } from '@vercel/node';
import { MCP_SCOPE, getMcpResourceUrl, getPublicBaseUrl } from '../_lib/mcpAuth.js';

/**
 * RFC 9728 OAuth 2.0 Protected Resource Metadata endpoint.
 * Tells Claude and MCP Inspector which OAuth 2.1 Authorization Server protects /api/mcp.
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
  const resourceUrl = getMcpResourceUrl(req);

  return res.status(200).json({
    resource: resourceUrl,
    authorization_servers: [baseUrl],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ['header']
  });
}
