import type { SupabaseClient } from '@supabase/supabase-js';

export const MEMBER_ACCESS_REVOKED = 'MEMBER_ACCESS_REVOKED';
export const MEMBER_ACCESS_UNAVAILABLE = 'MEMBER_ACCESS_UNAVAILABLE';
type Identity = { id: string; email?: string | null; user_metadata?: Record<string, any> };
export function isMemberIdentity(user: Identity): boolean {
  return user.user_metadata?.role === 'filho' || /@axecloud\.internal$/i.test(user.email || '');
}
export async function assertLiveMemberSession(sb: SupabaseClient, user: Identity): Promise<void> {
  if (!isMemberIdentity(user)) return;
  const { data, error } = await sb.from('filhos_de_santo').select('id').eq('user_id', user.id).limit(1);
  if (error) throw Object.assign(new Error('Não foi possível validar o vínculo do membro.'), { code: MEMBER_ACCESS_UNAVAILABLE });
  if (data?.length) return;
  // A legitimate house owner may also have a member registration. Deleting that
  // registration must not revoke their independent owner account.
  if (!/@axecloud\.internal$/i.test(user.email || '')) {
    const owner = await sb.from('perfil_lider').select('id,nome_terreiro').eq('id', user.id).maybeSingle();
    if (owner.error) throw Object.assign(new Error('Não foi possível validar o vínculo do membro.'), { code: MEMBER_ACCESS_UNAVAILABLE });
    if (owner.data?.nome_terreiro && owner.data.nome_terreiro !== 'Meu Terreiro') return;
  }
  throw Object.assign(new Error('Seu cadastro de membro foi excluído. Fale com a zeladoria.'), { code: MEMBER_ACCESS_REVOKED });
}

/** Unverified claims may only identify a revoked session for denial, never grant access. */
export function memberIdentityHint(token: string): Identity | null {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    if (!/^[a-f0-9-]{36}$/i.test(String(claims.sub || ''))) return null;
    const hint = { id: claims.sub, email: claims.email, user_metadata: claims.user_metadata };
    return isMemberIdentity(hint) ? hint : null;
  } catch { return null; }
}
