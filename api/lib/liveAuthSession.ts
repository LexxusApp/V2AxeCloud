import type { SupabaseClient } from '@supabase/supabase-js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Called only after GoTrue validated this JWT, or with its verified cache entry. */
export async function assertLiveAuthSession(sb: SupabaseClient, userId: string, token: string): Promise<void> {
  let sessionId: string | null = null;
  let claims: Record<string, unknown> | null = null;
  try { claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()); } catch {}
  if (claims?.sub && claims.sub !== userId) throw Object.assign(Error('Sessão revogada.'), { code: 'AUTH_SESSION_REVOKED' });
  if (claims?.session_id !== undefined) {
    if (typeof claims.session_id !== 'string' || !uuid.test(claims.session_id))
      throw Object.assign(Error('Sessão revogada.'), { code: 'AUTH_SESSION_REVOKED' });
    sessionId = claims.session_id;
  }
  // Legacy, already-verified JWTs without a session_id still require a live,
  // non-banned identity. Modern sessions are checked against auth.sessions.
  const { data, error } = await sb.rpc('platform_session_is_active', { p_user_id: userId, p_session_id: sessionId });
  if (error) throw Object.assign(Error('Não foi possível validar a sessão.'), { code: 'AUTH_SESSION_UNAVAILABLE' });
  if (data !== true) throw Object.assign(Error('Sua sessão foi revogada. Entre novamente.'), { code: 'AUTH_SESSION_REVOKED' });
}
