import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
import * as state from '../design-systems/menu-local-20261029/chatSendState';
import type { LocalInbox, LocalMessage } from '../design-systems/menu-local-20261029/messages';

const message = (id: string, date = '2026-11-30T15:00:00Z'): LocalMessage => ({ id, date, sender: 'self', body: id, state: 'sent' });
const inbox = (): LocalInbox => ({ drafts: { thread: { body: 'Olá' }, other: { body: 'Outro rascunho' } }, conversations: [
  { id: 'thread', kind: 'direct', title: '', memberIds: ['member'], unread: false, archived: false, created: '2026-11-30T15:00:00Z', messages: [message('old')] },
] });

test('pending sends render immediately, clear only their draft and survive a stale read', () => {
  const pending = state.pendingChatSend(inbox(), 'thread', { ...message('pending'), state: 'local' });
  assert.equal(pending.conversations[0].messages.at(-1)?.state, 'local');
  assert.equal(pending.drafts.thread.body, '');
  assert.equal(pending.drafts.other.body, 'Outro rascunho');
  const refreshed = state.reconcileInbox(pending, inbox());
  assert(refreshed.conversations[0].messages.some(row => row.id === 'pending'));
  assert.equal(refreshed.drafts.thread.body, '');
});

test('confirmation deduplicates a realtime echo and preserves another incoming message', () => {
  const pending = state.pendingChatSend(inbox(), 'thread', { ...message('pending'), state: 'local' });
  pending.conversations[0].messages.push(message('server-id'), message('incoming'));
  const confirmed = state.confirmChatSend(pending, 'thread', 'pending', message('server-id'));
  assert.equal(confirmed.conversations[0].messages.filter(row => row.id === 'server-id').length, 1);
  assert(!confirmed.conversations[0].messages.some(row => row.id === 'pending'));
  assert(confirmed.conversations[0].messages.some(row => row.id === 'incoming'));
  assert(state.reconcileInbox(confirmed, inbox()).conversations[0].messages.some(row => row.id === 'server-id'));
});

test('rollback preserves received messages, attachments and a newer draft', () => {
  const attachment = new File(['photo'], 'photo.png', { type: 'image/png' });
  const pending = state.pendingChatSend(inbox(), 'thread', { ...message('pending'), state: 'local' });
  pending.conversations[0].messages.push(message('incoming'));
  const restored = state.rollbackChatSend(pending, 'thread', 'pending', { body: 'Olá', attachment });
  assert.equal(restored.drafts.thread.attachment, attachment);
  assert.equal(restored.drafts.thread.body, 'Olá');
  assert(restored.conversations[0].messages.some(row => row.id === 'incoming'));
  assert(!restored.conversations[0].messages.some(row => row.id === 'pending'));
  pending.drafts.thread = { body: 'Novo texto' };
  assert.equal(state.rollbackChatSend(pending, 'thread', 'pending', { body: 'Antigo' }).drafts.thread.body, 'Novo texto');
});

test('refresh preserves loaded pagination and removes conversations no longer accessible', () => {
  const previous = inbox();
  previous.conversations[0].historyCursor = { id: 'older', date: '2026-10-01T12:00:00Z' };
  previous.conversations[0].hasMore = true;
  const snapshot = inbox();
  snapshot.conversations[0].historyCursor = { id: 'old', date: '2026-11-30T15:00:00Z' };
  const refreshed = state.reconcileInbox(previous, snapshot);
  assert.equal(refreshed.conversations[0].historyCursor?.id, 'older');
  assert.equal(refreshed.conversations[0].hasMore, true);
  assert.equal(state.reconcileInbox(previous, { conversations: [], drafts: {} }).conversations.length, 0);
});

function writerHarness(post: () => Promise<any>) {
  let current = inbox(), refreshes = 0, writes = 0, uploads = 0;
  const writers = new Map<string, Function>();
  const source = readFileSync('design-systems/menu-local-20261029/remote/communication.ts', 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(code, { exports: {}, Error, Promise, encodeURIComponent, require(id: string) {
    if (id === '../chatSendState') return state;
    if (id === './runtime') return { registerLoader() {}, registerWriter: (key: string, writer: Function) => writers.set(key, writer), publishValue: (_: string, next: LocalInbox) => { current = next; }, readValue: () => current, refreshResource: async () => { refreshes++; throw Error('GET offline'); } };
    if (id === './session') return { previewSession: () => ({ tenantId: 'tenant', userId: 'user' }), request: async (url: string) => {
      if (url.endsWith('/upload-url')) return { uploadUrl: 'signed', storageKey: 'tenant/media.png', messageType: 'image', contentType: 'image/png' };
      writes++; return post();
    } };
    if (id === './helpers') return { equal: (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), singleChange: (next: any[], before: any[]) => ({ row: next[0], old: before[0] }) };
    if (id === './uploads') return { uploadFile: async () => { uploads++; } };
    if (id === './notices' || id === './chatHistory' || id.includes('/supabase')) return {};
    throw Error('Unexpected dependency: ' + id);
  } });
  const send = (attachment?: File) => {
    const before = current, next = state.pendingChatSend(before, 'thread', { ...message('pending'), state: 'local', attachment });
    return writers.get('inbox')!(next, before);
  };
  return { send, current: () => current, counters: () => ({ refreshes, writes, uploads }) };
}

test('writer publishes before the HTTP response, then confirms without a history GET or duplicate POST', async () => {
  let resolve!: (result: any) => void;
  const h = writerHarness(() => new Promise(done => { resolve = done; }));
  const sending = h.send();
  assert.equal(h.current().conversations[0].messages.at(-1)?.state, 'local');
  resolve({ message: { id: 'confirmed', createdAt: '2026-11-30T15:00:01Z' } });
  await sending;
  assert.equal(h.current().conversations[0].messages.at(-1)?.id, 'confirmed');
  assert.equal(h.current().conversations[0].messages.at(-1)?.state, 'sent');
  assert.deepEqual(h.counters(), { writes: 1, refreshes: 0, uploads: 0 });
});

test('writer restores the draft on a rejected send without automatically resending', async () => {
  const h = writerHarness(async () => { throw Error('Sem conexão'); });
  await assert.rejects(h.send(), /Sem conexão/);
  assert.equal(h.current().drafts.thread.body, 'Olá');
  assert.equal(h.current().conversations[0].messages.length, 1);
  assert.equal(h.counters().writes, 1);
});

test('attachment confirmation replaces the local file with the authenticated stored media', async () => {
  const h = writerHarness(async () => ({ message: { id: 'confirmed-media' } }));
  await h.send(new File(['photo'], 'photo.png', { type: 'image/png' }));
  const sent = h.current().conversations[0].messages.find(row => row.id === 'confirmed-media')!;
  assert.equal(sent.attachment, undefined);
  assert.equal(sent.media?.url, '/api/v1/chat/media?key=tenant%2Fmedia.png');
  assert.equal(sent.media?.type, 'image');
  assert.deepEqual(h.counters(), { writes: 1, refreshes: 0, uploads: 1 });
});

test('read receipts allow typing and sending, while two simultaneous sends remain locked', async () => {
  const exports: any = {}, require = createRequire(import.meta.url);
  const source = readFileSync('design-systems/menu-local-20261029/remote/runtime.tsx', 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const modules: Record<string, unknown> = {
    react: { useEffect() {}, useSyncExternalStore: (_: unknown, snapshot: () => unknown) => snapshot() },
    './session': { previewSession: () => ({ userId: 'user', tenantId: 'tenant', profile: {} }) },
    '../operations': { currentOperation: () => undefined, isRemoteMutation: () => false },
    '../../shared/PageLoading': {}, '../../../src/lib/supabase': {}, './readModels': {}, './financeRead': {},
    '../../../cloudflare/pilot-granular-policy.js': {},
  };
  runInNewContext(code, { exports, require: (name: string) => modules[name] ?? require(name), Promise, Error, Date, Map, Set });
  const finishes: Array<() => void> = [];
  let remoteWrites = 0;
  exports.registerWriter('inbox', async () => { remoteWrites++; await new Promise<void>(resolve => { finishes.push(resolve); }); });
  const initial = inbox(); exports.publishValue('inbox', initial);
  const [, setInbox] = exports.useRemoteState('inbox', initial);
  const reading = setInbox({ ...initial, conversations: initial.conversations.map(thread => ({ ...thread, unread: true })) });
  await setInbox((latest: LocalInbox) => ({ ...latest, drafts: { ...latest.drafts, thread: { body: 'Posso continuar escrevendo' } } }));
  assert.equal(exports.readValue('inbox').drafts.thread.body, 'Posso continuar escrevendo');
  const sending = setInbox({ ...initial, conversations: [{ ...initial.conversations[0], messages: [...initial.conversations[0].messages, message('new')] }] });
  finishes[0](); await reading;
  await assert.rejects(setInbox({ ...initial, conversations: [{ ...initial.conversations[0], archived: true }] }), /operação em andamento/);
  finishes[1](); await sending;
  assert.equal(remoteWrites, 2);
});
