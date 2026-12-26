import { supabase } from './supabase';
import { authFetch } from './authenticatedFetch';

export async function saveMemberPassword(memberId: string, tenantId: string, password: string) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Entre novamente para definir a senha.');
  const response = await authFetch(`/api/children/${encodeURIComponent(memberId)}/access-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId, password }),
  }, session.access_token);
  const result = await response.json();
  if (!response.ok || result.success !== true) throw new Error(result.error || 'Não foi possível salvar a senha.');
  return result.delivery as { sent?: boolean; skipped?: boolean; error?: string } | undefined;
}

export async function resendMemberAccess(memberId: string, tenantId: string) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Entre novamente para reenviar o acesso.');
  const response = await authFetch(`/api/children/${encodeURIComponent(memberId)}/resend-access`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId }),
  }, session.access_token);
  const result = await response.json();
  if (!response.ok || result.success !== true || result.delivery?.sent !== true)
    throw new Error(result.error || 'Não foi possível enviar o acesso. A senha atual foi mantida.');
}
