import type { LocalInbox, LocalMessage, MessageDraft } from './messages';

export function mergeThreadMessages(previous: LocalMessage[], incoming: LocalMessage[]) {
  return [...new Map([...previous, ...incoming].map(message => [message.id, message])).values()]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/** A read started before a send must not erase that send or a newer draft. */
export function reconcileInbox(latest: LocalInbox | undefined, snapshot: LocalInbox): LocalInbox {
  if (!latest) return snapshot;
  return { ...snapshot, drafts: latest.drafts, conversations: snapshot.conversations.map(thread => {
    const previous = latest.conversations.find(item => item.id === thread.id);
    if (!previous) return thread;
    const keepCursor = previous.historyCursor && (!thread.historyCursor || previous.historyCursor.date < thread.historyCursor.date);
    return { ...thread, messages: mergeThreadMessages(previous.messages, thread.messages),
      ...(keepCursor ? { historyCursor: previous.historyCursor, hasMore: previous.hasMore } : {}) };
  }) };
}

export function pendingChatSend(inbox: LocalInbox, conversationId: string, message: LocalMessage): LocalInbox {
  return { ...inbox, drafts: { ...inbox.drafts, [conversationId]: { body: '' } },
    conversations: inbox.conversations.map(thread => thread.id === conversationId
      ? { ...thread, messages: mergeThreadMessages(thread.messages, [message]) } : thread) };
}

export function confirmChatSend(inbox: LocalInbox, conversationId: string, pendingId: string, confirmed: LocalMessage): LocalInbox {
  return { ...inbox, conversations: inbox.conversations.map(thread => thread.id === conversationId
    ? { ...thread, messages: mergeThreadMessages(thread.messages.filter(message => message.id !== pendingId), [confirmed]) } : thread) };
}

export function rollbackChatSend(inbox: LocalInbox, conversationId: string, pendingId: string, draft: MessageDraft): LocalInbox {
  const currentDraft = inbox.drafts[conversationId];
  return { ...inbox,
    drafts: currentDraft?.body || currentDraft?.attachment ? inbox.drafts : { ...inbox.drafts, [conversationId]: draft },
    conversations: inbox.conversations.map(thread => thread.id === conversationId
      ? { ...thread, messages: thread.messages.filter(message => message.id !== pendingId) } : thread) };
}
