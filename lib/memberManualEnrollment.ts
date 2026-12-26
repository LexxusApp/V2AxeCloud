import {normalizeMemberPhone} from './memberPhone.js';

// Exception requested by this house. Never authorize by an editable house name.
export const MANUAL_MEMBER_TENANT = '2df1daaf-14fe-4226-8fe1-f5f561221183';
export function manualMemberEnrollmentEnabled(tenantId?: string, userId?: string) {
  return tenantId === MANUAL_MEMBER_TENANT && userId === MANUAL_MEMBER_TENANT;
}
export type ManualMemberInput = {
  nome: string; email: string; whatsapp_phone: string; data_entrada: string; cargo: string;
  mensalidade_isento: boolean; display_birthday: boolean; receive_birthday_greetings: boolean;
};
const fields = ['nome','email','whatsapp_phone','data_entrada','cargo','mensalidade_isento','display_birthday','receive_birthday_greetings'];
export function validateManualMemberInput(value: unknown): ManualMemberInput {
  const invalid = (message: string): never => { throw Object.assign(Error(message), {statusCode:400}); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Confira os dados do membro.');
  const input = value as Record<string,unknown>;
  if (Object.keys(input).some(key => !fields.includes(key))) return invalid('O cadastro contém campos não permitidos.');
  for (const key of ['nome','email','whatsapp_phone','data_entrada','cargo']) {
    if (typeof input[key] !== 'string') return invalid('Confira os dados do membro.');
  }
  const nome = (input.nome as string).trim().replace(/\s+/g,' ');
  const email = (input.email as string).trim().toLowerCase();
  const cargo = (input.cargo as string).trim().replace(/\s+/g,' ');
  if (nome.length < 3 || nome.length > 120) return invalid('Informe o nome completo, de 3 a 120 caracteres.');
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return invalid('Informe um e-mail válido ou deixe em branco.');
  if (!cargo || cargo.length > 60) return invalid('Digite o cargo / função, com até 60 caracteres.');
  const whatsapp_phone = normalizeMemberPhone(input.whatsapp_phone);
  if (!whatsapp_phone) return invalid('Informe um WhatsApp válido com DDD ou +DDI.');
  const data_entrada = input.data_entrada as string;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data_entrada) || !Number.isFinite(Date.parse(data_entrada+'T12:00:00Z')) || new Date(data_entrada+'T12:00:00Z').toISOString().slice(0,10) !== data_entrada) return invalid('Informe uma data de entrada válida.');
  for (const key of ['mensalidade_isento','display_birthday','receive_birthday_greetings']) {
    if (typeof input[key] !== 'boolean') return invalid('Confira as preferências do membro.');
  }
  return {nome,email,whatsapp_phone,data_entrada,cargo,mensalidade_isento:input.mensalidade_isento as boolean,
    display_birthday:input.display_birthday as boolean,receive_birthday_greetings:input.receive_birthday_greetings as boolean};
}
