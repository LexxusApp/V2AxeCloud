type WhatsAppDispatch = {
  sent?: number;
  queued?: number;
  errors?: number;
  status?: string;
};

export type GiraNoticeResult = {
  whatsapp?: WhatsAppDispatch;
  nightMode?: { queued?: number };
};

export function giraWhatsAppFeedback(result?: GiraNoticeResult, creating = false): {
  message: string;
  type: 'success' | 'info' | 'error';
} {
  const whatsapp = result?.whatsapp;
  const sent = whatsapp?.sent || 0;
  const queued = whatsapp?.queued ?? (creating ? 0 : result?.nightMode?.queued ?? 0);
  const errors = whatsapp?.errors || 0;
  const prefix = creating ? 'Gira marcada. ' : '';
  if (queued > 0 || sent > 0) {
    const messages = [];
    if (sent > 0) messages.push(sent === 1 ? '1 aviso enviado.' : `${sent} avisos enviados.`);
    if (queued > 0) messages.push(queued === 1
      ? '1 aviso agendado para sair a partir das 08h, no horário de Brasília.'
      : `${queued} avisos agendados para sair a partir das 08h, no horário de Brasília.`);
    if (errors > 0) messages.push(errors === 1 ? '1 envio sem confirmação.' : `${errors} envios sem confirmação.`);
    return { message: prefix + messages.join(' '), type: queued > 0 || errors > 0 ? 'info' : 'success' };
  }
  switch (whatsapp?.status) {
    case 'no_recipients':
      return { message: prefix + 'A corrente não tem destinatários disponíveis para este aviso.', type: 'info' };
    case 'channel_offline':
      return { message: prefix + 'O canal do WhatsApp está indisponível.', type: 'error' };
    case 'disabled':
      return { message: prefix + 'Os avisos de gira estão desativados nas configurações.', type: 'info' };
    case 'failed':
      return { message: prefix + 'Não foi possível confirmar o envio dos avisos pelo WhatsApp.', type: 'error' };
    case 'already_sent':
      return { message: prefix + 'Já existe um pedido de envio para esta gira.', type: 'info' };
    case 'queued':
      return { message: prefix + 'O sistema está preparando os avisos à corrente.', type: 'info' };
    default:
      return creating
        ? { message: 'Gira marcada na agenda.', type: 'success' }
        : { message: 'O envio do aviso ainda não foi confirmado.', type: 'info' };
  }
}
