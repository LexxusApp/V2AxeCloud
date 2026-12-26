import type { LocalTicket } from '../completion';

/** Keep the original requests and include tickets registered by the current service. */
export async function loadSupportHistory(request: (path: string) => Promise<any>): Promise<LocalTicket[]> {
  const legacy = await request('/api/pilot/support');
  if (!Array.isArray(legacy.tickets)) throw Error('Histórico do suporte inválido.');
  const tickets = new Map<string, LocalTicket>(legacy.tickets.map((row: LocalTicket) => [row.id, row]));
  for (let page = 0; ; page++) {
    const result = await request('/api/v1/support?page=' + page + '&limit=30');
    if (!Array.isArray(result.tickets)) throw Error('Histórico do suporte inválido.');
    for (let offset = 0; offset < result.tickets.length; offset += 4) {
      await Promise.all(result.tickets.slice(offset, offset + 4).map(async (summary: any) => {
        const detail = await request('/api/v1/support/' + encodeURIComponent(summary.id));
        if (detail.ticket?.id !== summary.id || !Array.isArray(detail.messages)) throw Error('Conversa do suporte inválida.');
        const row = detail.ticket, old = tickets.get(row.id);
        const messages = new Map((old?.messages || []).map(message => [message.id, message]));
        for (const message of detail.messages) messages.set(message.id, { id: message.id, text: message.body,
          created: message.created_at, authorRole: message.author_role, delivery: 'confirmed' });
        tickets.set(row.id, { ...old, id: row.id, category: old?.category || row.category || 'Uso do sistema',
          subject: row.subject, text: row.description, status: row.status, created: row.created_at,
          responsible: old?.responsible || row.owner_name, house: old?.house || row.house_name,
          delivery: 'confirmed', deliveryError: '', serverUpdatedAt: row.updated_at,
          messages: [...messages.values()].sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id)) });
      }));
    }
    if (!result.hasMore) break;
    if (page >= 1000 || !result.tickets.length) throw Error('Paginação do suporte inválida.');
  }
  return [...tickets.values()].sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
}
