import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { VercelRequest } from '@vercel/node';

export const ALLOWED_DOCUMENT_ROLES = new Set(['Admin', 'Accountant']);

export class HttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}

export function getSupabaseUrl(): string {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  if (!url) {
    throw new HttpError(500, 'Server misconfiguration: SUPABASE_URL is missing.');
  }
  return url;
}

export function getSupabaseAnonKey(): string {
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  if (!key) {
    throw new HttpError(500, 'Server misconfiguration: SUPABASE_ANON_KEY is missing.');
  }
  return key;
}

export function getServiceRoleClient(): SupabaseClient {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!serviceKey) {
    throw new HttpError(500, 'Server misconfiguration: SUPABASE_SERVICE_ROLE_KEY is missing.');
  }
  return createClient(getSupabaseUrl(), serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
}

export interface AuthContext {
  user: User;
  role: string;
  adminClient: SupabaseClient;
}

export function extractBearerToken(req: VercelRequest): string | null {
  const header = req.headers?.authorization || req.headers?.Authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/**
 * Verifies the caller's Supabase JWT and ensures the user is active and has an
 * authorized role (Admin or Accountant). Refuses unauthenticated requests with 401
 * and unauthorized roles with 403.
 */
export async function requireAuthorizedUser(req: VercelRequest): Promise<AuthContext> {
  const token = extractBearerToken(req);
  if (!token) {
    throw new HttpError(401, 'Authentication required. Please sign in and retry.');
  }

  const adminClient = getServiceRoleClient();

  const { data: userData, error: authError } = await adminClient.auth.getUser(token);
  if (authError || !userData?.user) {
    throw new HttpError(401, 'Invalid or expired session token. Please sign in again.');
  }

  const { data: profile, error: profileError } = await adminClient
    .from('profiles')
    .select('role, is_active')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (profileError || !profile) {
    throw new HttpError(403, 'User profile not found.');
  }

  if (profile.is_active === false) {
    throw new HttpError(403, 'This account has been deactivated.');
  }

  if (!ALLOWED_DOCUMENT_ROLES.has(profile.role)) {
    throw new HttpError(403, 'Insufficient permissions. Only Admin and Accountant roles can access document PDFs.');
  }

  return {
    user: userData.user,
    role: profile.role,
    adminClient
  };
}
