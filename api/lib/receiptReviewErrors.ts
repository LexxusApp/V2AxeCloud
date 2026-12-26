import {safeErrorMessage} from './safeError.js';

const conflicts = {
  financeiro_comprovantes_id_transacao_uidx: {
    code: 'RECEIPT_TRANSACTION_ALREADY_USED',
    message: 'Este identificador bancário já foi usado para confirmar um pagamento. Confira o ID/E2E da transação no comprovante. A mensalidade não recebeu uma nova baixa.',
  },
  financeiro_comprovantes_arquivo_sha256_uidx: {
    code: 'RECEIPT_FILE_ALREADY_USED',
    message: 'Este comprovante já foi usado para confirmar um pagamento. Confira o histórico antes de enviar novamente.',
  },
  mensalidade_comprovante_active_file: {
    code: 'RECEIPT_FILE_ALREADY_SUBMITTED',
    message: 'Este comprovante já foi enviado. Consulte o envio existente; não é necessário anexar o arquivo novamente.',
  },
  mensalidade_comprovante_open_due: {
    code: 'RECEIPT_REVIEW_ALREADY_OPEN',
    message: 'Esta mensalidade já possui um comprovante em análise. Consulte o envio existente.',
  },
} as const;

export function receiptReviewError(error: unknown) {
  const input = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const databaseCode = String(input.code || '');
  const explicitStatus = Number(input.statusCode);
  const status = Number.isInteger(explicitStatus) && explicitStatus >= 400 && explicitStatus <= 599 ? explicitStatus
    : databaseCode === '23505' ? 409 : databaseCode === '42501' ? 403
    : ['22023','22P02','22007','22008','23514'].includes(databaseCode) ? 422 : 500;
  // PostgREST puts the constraint in message; pg clients may expose it separately.
  // Never return database details, conflicting values or another member's data.
  const constraint = Object.keys(conflicts).find(name => input.constraint === name
    || String(input.message || '').includes('"' + name + '"'));
  const conflict = databaseCode === '23505' && constraint ? conflicts[constraint as keyof typeof conflicts] : null;
  return {
    status,
    code: conflict?.code || (status === 409 ? 'RECEIPT_CONFLICT' : 'RECEIPT_REQUEST_FAILED'),
    message: conflict?.message || safeErrorMessage(error, status === 409
      ? 'Não foi possível confirmar a decisão porque há um registro em conflito. Atualize o histórico antes de tentar novamente. Nenhuma nova baixa foi confirmada.'
      : 'Não foi possível concluir. Tente novamente.'),
    databaseCode,
    constraint: constraint || null,
  };
}
