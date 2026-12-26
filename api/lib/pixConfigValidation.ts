import { normalizePixKey, buildStaticPixPayload } from '../../src/lib/pixPayload.js';

/** Validate every supplied field before any persistence, including partial updates. */
export function validatedPixConfig(input: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (input.chave_pix !== undefined || input.tipo_chave !== undefined || input.nome_beneficiario !== undefined) {
    if (typeof input.chave_pix !== 'string' || typeof input.tipo_chave !== 'string' || typeof input.nome_beneficiario !== 'string') {
      throw Error('Informe a chave Pix, seu tipo e o beneficiário.');
    }
    const key = normalizePixKey(input.chave_pix, input.tipo_chave);
    const name = input.nome_beneficiario.trim();
    if (name.length < 3 || name.length > 140) throw Error('Informe um nome de beneficiário válido.');
    buildStaticPixPayload({ chave_pix: key, tipo_chave: input.tipo_chave, nome_beneficiario: name }, 1, '***', '');
    result.chave_pix = key;
    result.tipo_chave = input.tipo_chave.trim().toLowerCase();
    result.nome_beneficiario = name;
  }
  if (input.valor_mensalidade !== undefined) {
    const raw = input.valor_mensalidade;
    if ((typeof raw !== 'number' && typeof raw !== 'string') || !/^\d+(?:\.\d{1,2})?$/.test(String(raw))) {
      throw Error('Informe um valor de mensalidade válido, com até duas casas decimais.');
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0 || value > 999999999.99) throw Error('Informe um valor de mensalidade positivo.');
    result.valor_mensalidade = value;
  }
  if (input.dia_vencimento !== undefined) {
    const day = input.dia_vencimento;
    if ((typeof day !== 'number' && typeof day !== 'string') || !/^\d{1,2}$/.test(String(day)) || Number(day) < 1 || Number(day) > 31) {
      throw Error('Informe um dia de vencimento inteiro entre 1 e 31.');
    }
    result.dia_vencimento = Number(day);
  }
  if (input.mensalidade_ativa !== undefined) {
    if (typeof input.mensalidade_ativa !== 'boolean') throw Error('Informe uma opção de cobrança válida.');
    result.mensalidade_ativa = input.mensalidade_ativa;
  }
  if (!Object.keys(result).length) throw Error('Informe a configuração que deseja alterar.');
  return result;
}
