import type { SupabaseClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';

const unavailable = () => Object.assign(new Error('Não foi possível preparar o acesso deste membro. Confira o cadastro ou procure o suporte.'), { statusCode: 409 });
/** Generate, never email, a one-use Auth link. Existing passwords and sessions are untouched. */
export async function createMemberAccessLink(sb: SupabaseClient, child: { id: string; user_id?: string | null; nome?: string | null; status?: string | null }) {
  if (['inativo', 'desligado', 'falecido', 'cancelado'].includes(String(child.status || '').trim().toLowerCase())) throw unavailable();
  let user: any;
  if (child.user_id) {
    const result = await sb.auth.admin.getUserById(child.user_id);
    if (result.error || !result.data.user) throw unavailable();
    user = result.data.user;
  } else {
    const email = `f_${child.id}@axecloud.internal`;
    // An interrupted first login may already have created the exact shadow identity.
    for (let page = 1; ; page++) {
      const result = await sb.auth.admin.listUsers({ page, perPage: 200 });
      if (result.error) throw unavailable();
      user = result.data.users.find((item: { email?: string }) => item.email?.toLowerCase() === email);
      if (user || result.data.users.length < 200) break;
    }
    if (!user) {
      const result = await sb.auth.admin.createUser({ email, password: randomBytes(36).toString('base64url'), email_confirm: true, user_metadata: { nome: child.nome, role: 'filho' } });
      if (result.error || !result.data.user) throw unavailable();
      user = result.data.user;
    }
  }
  if (!user.email || ['admin', 'lider', 'zelador', 'super_admin'].includes(String(user.user_metadata?.role || '').toLowerCase()) || (user.banned_until && Date.parse(user.banned_until) > Date.now())) throw unavailable();
  const profile = await sb.from('perfil_lider').select('id,nome_terreiro,is_admin_global').eq('id', user.id).maybeSingle();
  if (profile.error || profile.data?.is_admin_global || (profile.data?.nome_terreiro && profile.data.nome_terreiro !== 'Meu Terreiro')) throw unavailable();
  const links = await sb.from('filhos_de_santo').select('id').eq('user_id', user.id);
  if (links.error || (links.data || []).some(item => item.id !== child.id)) throw unavailable();
  if (!child.user_id) {
    const binding = await sb.from('filhos_de_santo').update({ user_id: user.id }).eq('id', child.id).is('user_id', null).select('id');
    if (binding.error || binding.data?.length !== 1) throw unavailable();
  }
  // generateLink does not send mail; delivery is exclusively the member's registered WhatsApp.
  const { data, error } = await sb.auth.admin.generateLink({ type: 'magiclink', email: user.email });
  const token = data?.properties?.hashed_token;
  if (error || data?.user?.id !== user.id || !/^(?:[a-f0-9]{56}|[a-f0-9]{64})$/i.test(token || '')) throw unavailable();
  return `https://axecloud.com.br/entrar?modo=filho#member-access=${token}`;
}
