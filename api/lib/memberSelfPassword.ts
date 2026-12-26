import { timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hashMemberPassword, validMemberPassword, verifyMemberPassword } from './memberAccessPassword.js';

function fail(message: string, statusCode = 400): never {
  throw Object.assign(new Error(message), { statusCode });
}

/** Only a row bound to the verified Auth user may be changed. Never accept a child/tenant ID. */
export async function changeOwnMemberPassword(sb: SupabaseClient, userId: string, body: any) {
  const { currentPassword, newPassword, confirmPassword } = body || {};
  if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 128)
    fail('Informe sua senha atual.');
  if (!validMemberPassword(newPassword))
    fail('Use de 8 a 128 caracteres, sem espaços, com maiúscula, minúscula, número e símbolo.');
  if (newPassword !== confirmPassword) fail('A confirmação da nova senha não confere.');
  if (currentPassword === newPassword) fail('A nova senha deve ser diferente da senha atual.');

  const { data: child, error: childError } = await sb.from('filhos_de_santo')
    .select('id,cpf,user_id').eq('user_id', userId).maybeSingle();
  if (childError) throw childError;
  if (!child || child.user_id !== userId) fail('Seu cadastro de membro não foi encontrado.', 403);
  const { data: credential, error } = await sb.from('member_access_passwords')
    .select('password_hash,legacy_login_disabled').eq('filho_id', child.id).maybeSingle();
  if (error) throw error;
  const legacy = String(child.cpf || '').replace(/\D/g, '').slice(0, 6);
  const legacyMatch = credential?.legacy_login_disabled !== true && /^\d{6}$/.test(currentPassword)
    && legacy.length === 6 && timingSafeEqual(Buffer.from(currentPassword), Buffer.from(legacy));
  const personalMatch = credential && await verifyMemberPassword(currentPassword, credential.password_hash);
  if (!legacyMatch && !personalMatch) fail('Senha atual incorreta.', 403);

  const values = { password_hash: await hashMemberPassword(newPassword), legacy_login_disabled: true,
    updated_at: new Date().toISOString() };
  // Compare the old hash so two requests (including a manager reset) cannot silently overwrite each other.
  const query = credential
    ? sb.from('member_access_passwords').update(values).eq('filho_id', child.id).eq('password_hash', credential.password_hash)
    : sb.from('member_access_passwords').upsert({ filho_id: child.id, ...values }, { onConflict: 'filho_id', ignoreDuplicates: true });
  const { data: changed, error: writeError } = await query.select('filho_id').maybeSingle();
  if (writeError) throw writeError;
  if (!changed) fail('Sua senha foi alterada por outra operação. Confira a senha atual e tente novamente.', 409);
}

export async function isLegacyMemberLoginDisabled(sb: SupabaseClient, childId: string): Promise<boolean> {
  const { data, error } = await sb.from('member_access_passwords')
    .select('legacy_login_disabled').eq('filho_id', childId).maybeSingle();
  if (error) throw error;
  return data?.legacy_login_disabled === true;
}
