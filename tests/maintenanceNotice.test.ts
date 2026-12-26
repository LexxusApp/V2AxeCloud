import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { fromMaintenanceLocalDate, maintenanceNoticeVisible, maintenanceWindowLabel, toMaintenanceLocalDate, validateMaintenanceNotice, type MaintenanceNotice } from '../lib/maintenanceNotice';
import { MAINTENANCE_SETTING_ID, registerMaintenanceNoticeRoutes } from '../api/lib/maintenanceNoticeRoutes';

const base = (now = Date.now()) => ({ title: 'Manutenção programada', message: 'Vamos atualizar o sistema.\nPode haver instabilidade.', maintenanceStartsAt: new Date(now + 3_600_000).toISOString(), maintenanceEndsAt: new Date(now + 7_200_000).toISOString(), visibleFrom: new Date(now - 1000).toISOString(), visibleUntil: new Date(now + 7_200_000).toISOString(), published: true });
test('schedules include their first instant and expire at the last, even if the network fails', () => {
  const now = Date.now(), notice = { ...base(now), revision: 'one', updatedAt: '' };
  assert.equal(maintenanceNoticeVisible(notice, Date.parse(notice.visibleFrom) - 1), false);
  assert.equal(maintenanceNoticeVisible(notice, Date.parse(notice.visibleFrom)), true);
  assert.equal(maintenanceNoticeVisible(notice, Date.parse(notice.visibleUntil)), false);
  assert.equal(maintenanceNoticeVisible({ ...notice, published: false }, now), false);
  assert.equal(maintenanceNoticeVisible(null, now), false);
});
test('validates required text, bounds, windows, expiration and explicit time zones', () => {
  const valid = base(); assert.equal(validateMaintenanceNotice({ ...valid, title: '  Aviso  ' }).title, 'Aviso');
  for (const bad of [
    { title: '' }, { title: 'a'.repeat(101) }, { message: 'a'.repeat(601) }, { published: 'true' },
    { maintenanceStartsAt: '2026-12-13T18:00' }, { maintenanceEndsAt: valid.maintenanceStartsAt },
    { visibleFrom: valid.visibleUntil }, { visibleUntil: valid.maintenanceStartsAt },
    { ...base(Date.now() - 86_400_000) },
  ]) assert.throws(() => validateMaintenanceNotice({ ...valid, ...bad }));
});
test('Brasília wall time is independent of the browser location, including midnight and invalid dates', () => {
  assert.equal(fromMaintenanceLocalDate('2026-12-15T22:00'), '2026-12-16T01:00:00.000Z');
  assert.equal(toMaintenanceLocalDate('2026-12-16T01:00:00.000Z'), '2026-12-15T22:00');
  assert.equal(fromMaintenanceLocalDate('2026-02-30T22:00'), '');
  assert.equal(fromMaintenanceLocalDate('nada'), '');
  const label = maintenanceWindowLabel({ maintenanceStartsAt: '2026-12-16T02:00:00Z', maintenanceEndsAt: '2026-12-16T04:00:00Z' });
  assert.match(label, /15\/12\/2026/); assert.match(label, /16\/12\/2026/); assert.match(label, /Brasília/);
});

test('HTTP: only the console admin publishes; members and managers read the same persisted notice; end removes it', async () => {
  const store = new Map<string, unknown>(); let reads = 0, writes = 0, failRead = false, failWrite = false;
  const db = { from(table: string) {
    if (table === 'access_logs') return { insert: async () => ({ error: null }) };
    assert.equal(table, 'global_settings'); let id = '';
    const query = { select: () => query, eq: (_key: string, value: string) => { id = value; return query; }, maybeSingle: async () => { reads++; return failRead ? { error: Error('database failure'), data: null } : { data: store.has(id) ? { data: store.get(id) } : null, error: null }; }, upsert: async (row: any) => { if (failWrite) return { error: Error('database failure') }; writes++; store.set(row.id, row.data); return { error: null }; } };
    return query;
  } };
  const app = express(); app.use(express.json());
  registerMaintenanceNoticeRoutes(app, { supabaseAdmin: db as any, verifyUser: async token => ({ user: ['admin', 'manager', 'member'].includes(token) ? { id: token } : null, error: null }) }, async (req, res) => {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (token !== 'admin') { res.status(token ? 403 : 401).json({ error: 'forbidden' }); return null; }
    return { user: { id: 'admin' } };
  });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const request = async (path: string, token?: string, body?: unknown) => {
    const response = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json(), cache: response.headers.get('cache-control') };
  };
  const api = '/api/admin-console/maintenance-notice', publicApi = '/api/system/maintenance-notice';
  try {
    assert.equal((await request(publicApi)).status, 401);
    assert.equal((await request(publicApi, 'invalid')).status, 401);
    assert.equal((await request(api, 'member')).status, 403);
    assert.equal((await request(api, 'manager', base())).status, 403); assert.equal(writes, 0);
    assert.equal((await request(api, 'admin')).data.notice, null);
    const invalid = await request(api, 'admin', { ...base(), title: '' }); assert.equal(invalid.status, 400); assert.equal(writes, 0);
    const published = await request(api, 'admin', base()); assert.equal(published.status, 200); assert.ok(published.data.notice.revision); assert.equal(store.has(MAINTENANCE_SETTING_ID), true);
    for (const role of ['manager', 'member']) { const result = await request(publicApi, role); assert.deepEqual(result.data.notice, published.data.notice); assert.match(result.cache || '', /no-store/); }
    const before = reads; await request(publicApi, 'member'); assert.equal(reads, before, 'polling reuses the short shared read cache');
    assert.equal((await request(api + '/end', 'member', {})).status, 403);
    const ended = await request(api + '/end', 'admin', {}); assert.equal(ended.data.notice.published, false); assert.equal((await request(publicApi, 'member')).data.notice, null);
    const scheduled = { ...base(), visibleFrom: new Date(Date.now() + 1_800_000).toISOString() };
    const future = await request(api, 'admin', scheduled); assert.equal(future.status, 200); assert.equal(maintenanceNoticeVisible(future.data.notice), false);
    const previous = store.get(MAINTENANCE_SETTING_ID); failWrite = true;
    assert.equal((await request(api, 'admin', base())).status, 503); assert.deepEqual(store.get(MAINTENANCE_SETTING_ID), previous); failWrite = false;
    failRead = true; assert.equal((await request(api, 'admin')).status, 503);
    store.set(MAINTENANCE_SETTING_ID, { ...base(Date.now() - 86_400_000), revision: 'expired', updatedAt: '' } as MaintenanceNotice); failRead = false;
    await request(api, 'admin'); assert.equal((await request(publicApi, 'manager')).data.notice, null);
  } finally { server.close(); await once(server, 'close'); }
});
