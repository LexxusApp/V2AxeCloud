import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { SupabaseClient } from '@supabase/supabase-js';
import { formatFilhoMatricula, parseFilhoLoginId } from '../../lib/filhoMatricula.js';
import { validateStrongPassword } from '../../lib/passwordPolicy.js';
import { memberPhoneIdentity } from '../../lib/memberPhone.js';

const derive = promisify(scrypt);
export async function hasMemberAccessPassword(sb: SupabaseClient, childId: string): Promise<boolean> {
  const { data, error } = await sb.from('member_access_passwords').select('filho_id').eq('filho_id', childId).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
export function validMemberPassword(password: string): boolean {
  return typeof password === 'string' && password.length <= 128 && !/\s/.test(password) && validateStrongPassword(password).ok;
}
export async function hashMemberPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const hash = await derive(password, salt, 64) as Buffer;
  return `${salt}:${hash.toString('hex')}`;
}
export async function verifyMemberPassword(password: string, stored: string): Promise<boolean> {
  if (!validMemberPassword(password) || !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored)) return false;
  const [salt, hash] = stored.split(':');
  const actual = await derive(password, salt, 64) as Buffer;
  return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}
/** Only the current password supplied by the manager may enter the outbound template. */
export async function memberPasswordForDelivery(sb: SupabaseClient, childId: string, password: unknown): Promise<string> {
  const { data, error } = await sb.from('member_access_passwords').select('password_hash').eq('filho_id', childId).maybeSingle();
  if (error) throw error;
  if (typeof password !== 'string' || !data || !await verifyMemberPassword(password, data.password_hash))
    throw Object.assign(new Error('Para enviar o acesso, defina e confirme a senha do membro.'), { statusCode: 400 });
  return password;
}
export async function setMemberAccessPassword(sb: SupabaseClient, childId: string, password: string): Promise<void> {
  if (!validMemberPassword(password)) throw Object.assign(new Error('Use de 8 a 128 caracteres, sem espaços, com maiúscula, minúscula, número e símbolo.'), { statusCode: 400 });
  const { error } = await sb.from('member_access_passwords').upsert({
    filho_id: childId, password_hash: await hashMemberPassword(password), updated_at: new Date().toISOString(),
  }, { onConflict: 'filho_id' });
  if (error) throw error;
}
function phoneDigits(input: unknown): string {
  let digits = String(input || '').replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length === 12 || digits.length === 13) digits = digits.replace(/^55/, '');
  return digits;
}
export function memberIdentifierMatches(child: any, identifier: string): boolean {
  const value = identifier.trim();
  if (value.includes('@')) return Boolean(child.email) && String(child.email).trim().toLowerCase() === value.toLowerCase();
  const parsed = parseFilhoLoginId(value);
  if (parsed?.kind === 'uuid') return child.id === parsed.uuidPrefix.toLowerCase();
  if (parsed?.kind === 'matricula') return formatFilhoMatricula(child.id, child.data_entrada).toLowerCase() === value.toLowerCase()
    || formatFilhoMatricula(child.id, child.data_entrada).replaceAll('-', '').toLowerCase() === value.toLowerCase();
  const identity = memberPhoneIdentity(value);
  if (/^[\d\s()+.-]+$/.test(value) && identity)
    return [child.whatsapp_phone, child.telefone].some(phone => memberPhoneIdentity(phone) === identity);
  return parsed?.kind === 'prefix' && /^[a-f0-9-]+$/i.test(value) && parsed.uuidPrefix.length >= 12
    && child.id.replaceAll('-', '').toLowerCase().startsWith(parsed.uuidPrefix);
}
export async function findMemberByAccessPassword(sb: SupabaseClient, identifier: string, password: string): Promise<any | null> {
  if (!validMemberPassword(password)) return null;
  const { data: candidates, error } = await sb.rpc('find_members_for_password_login', { p_identifier: identifier });
  if (error) throw error;
  if (!candidates?.length || candidates.length > 20) return null;
  const children = candidates.filter((child: any) => memberIdentifierMatches(child, identifier));
  if (!children.length) return null;
  const { data: credentials, error: credentialError } = await sb.from('member_access_passwords')
    .select('filho_id,password_hash').in('filho_id', children.map((child: any) => child.id));
  if (credentialError) throw credentialError;
  const matches: any[] = [];
  for (const credential of credentials || []) {
    if (await verifyMemberPassword(password, credential.password_hash))
      matches.push(children.find((child: any) => child.id === credential.filho_id));
  }
  return matches.length === 1 ? matches[0] : null;
}
