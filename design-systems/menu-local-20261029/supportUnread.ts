export type SupportReplyNotice = { id: string; read: boolean; ticketId?: string };

/** Count replies, not tickets, and never mix chat or financial notifications. */
export function unreadSupportReplies<T extends SupportReplyNotice>(notices: T[]): T[] {
  return [...new Map(notices.filter(row => row.id.startsWith('suporte:') && !row.read && row.ticketId)
    .map(row => [row.id, row])).values()];
}

/** A response is read only after its text was loaded in the selected ticket. */
export function visibleSupportReplyIds(notices: SupportReplyNotice[], ticket: {
  id: string; messages: { id: string; authorRole?: string }[];
}): string[] {
  const visible = new Set(ticket.messages.filter(message => message.authorRole === 'support')
    .map(message => 'suporte:' + message.id));
  return unreadSupportReplies(notices).filter(row => row.ticketId === ticket.id && visible.has(row.id)).map(row => row.id);
}
