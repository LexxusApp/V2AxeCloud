import type {SupabaseClient, User} from '@supabase/supabase-js';
import {STUDY_VIDEO_PILOT_TENANT} from '../../lib/studyVideoPolicy.js';

export type StudyVideoAccess = {tenantId: string; userId: string; name: string; canHost: boolean};

/** This pilot intentionally has no global-admin or client-supplied email bypass. */
export async function resolveStudyVideoAccess(sb: SupabaseClient, user: Pick<User, 'id' | 'email'>, requestedTenant: unknown): Promise<StudyVideoAccess | null> {
  if (requestedTenant !== STUDY_VIDEO_PILOT_TENANT) return null;
  const {data: owner, error} = await sb.from('perfil_lider')
    .select('id, tenant_id, nome_terreiro, is_blocked, deleted_at').eq('id', STUDY_VIDEO_PILOT_TENANT).maybeSingle();
  if (error) throw error;
  if (!owner || owner.tenant_id !== STUDY_VIDEO_PILOT_TENANT || owner.is_blocked || owner.deleted_at) return null;
  if (user.id === owner.id) return {tenantId: owner.tenant_id, userId: user.id, name: 'Zeladoria · ' + owner.nome_terreiro, canHost: true};

  // A member needs an actual current database link, including accounts with a shadow login.
  let query = sb.from('filhos_de_santo').select('id, user_id, nome, status, lider_id, tenant_id');
  const shadow = String(user.email || '').match(/^f_([0-9a-f-]{36})@axecloud\.internal$/i);
  query = shadow ? query.eq('id', shadow[1]) : query.eq('user_id', user.id);
  const {data: members, error: memberError} = await query
    .or(`lider_id.eq.${owner.id},tenant_id.eq.${owner.tenant_id}`).limit(2);
  if (memberError) throw memberError;
  if (!members || members.length !== 1) return null;
  const member = members[0];
  if (member.user_id && member.user_id !== user.id) return null;
  if (String(member.status || '').trim().toLowerCase() !== 'ativo') return null;
  // Reject inconsistent cross-house records rather than trusting one matching column.
  if (member.lider_id && member.lider_id !== owner.id || member.tenant_id && member.tenant_id !== owner.tenant_id) return null;
  return {tenantId: owner.tenant_id, userId: user.id, name: String(member.nome || 'Membro da casa').slice(0, 100), canHost: false};
}
