import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerMemberPasswordRoutes } from '../api/lib/memberPasswordRoutes';
import { verifyMemberPassword } from '../api/lib/memberAccessPassword';

function setup(kind: 'owner'|'member'|'manager'|'reader' = 'owner') {
  const owner = randomUUID(), tenant = owner, actor = kind === 'owner' ? owner : randomUUID();
  const childId = randomUUID(), foreign = randomUUID(), writes: any[] = [];
  const actorChild = { id: randomUUID(), user_id: actor, tenant_id: tenant, lider_id: owner, status: 'Ativo' };
  const tables: any = {
    perfil_lider: [{ id: owner, tenant_id: tenant, nome_terreiro: 'Casa', is_admin_global: false }],
    filhos_de_santo: [{ id: childId, user_id: randomUUID(), tenant_id: tenant, lider_id: owner }, { id: foreign, user_id: randomUUID(), tenant_id: randomUUID(), lider_id: randomUUID() }, ...(kind === 'owner' ? [] : [actorChild])],
    piloto_coadministradores: ['manager','reader'].includes(kind) ? [{ tenant_id: tenant, filho_id: actorChild.id, user_id: actor, ativo: true, permissoes: { members: kind === 'manager' ? 'gerenciar' : 'visualizar' } }] : [],
  };
  const user = { id: actor, email: `${actor}@example.invalid` };
  const sb: any = { auth: { getUser: async () => ({ data: { user }, error: null }), admin: { getUserById: async () => ({ data: { user } }) } }, from(table: string) {
    let rows = tables[table] || [];
    const q: any = {
      select: () => q,
      eq: (key: string, value: any) => { rows = rows.filter((row: any) => row[key] === value); return q; },
      or: (filters: string) => { rows = rows.filter((row: any) => filters.split(',').some(filter => { const [key,op,...value] = filter.split('.'); return op === 'eq' && String(row[key]) === value.join('.'); })); return q; },
      maybeSingle: async () => ({ data: rows[0] || null, error: null }),
      upsert: async (value: any) => { writes.push({ table, value }); return { error: null }; },
      then: (resolve: any) => resolve({ data: rows, error: null }),
    }; return q;
  } };
  const handlersByPath: Record<string, any> = {};
  const deliveries: any[] = [];
  let failDelivery = false;
  registerMemberPasswordRoutes({ post(path: string, ...handlers: any[]) { handlersByPath[path] = handlers.at(-1); } } as any, sb, async (_sb, input) => {
    deliveries.push(input);
    if (failDelivery) throw Error('Provider unavailable');
    return { success: true };
  });
  async function call(id = childId, body: any = { tenantId: tenant, password: 'NovaSenha@2026' }, signedIn = true, action = 'access-password') {
    const response: any = { statusCode: 200, headers: {}, setHeader(key: string,value: string) { this.headers[key] = value; }, status(code: number) { this.statusCode = code; return this; }, json(value: any) { this.body = value; return this; } };
    await handlersByPath['/api/children/:id/'+action]({ params: { id }, headers: signedIn ? { authorization: `Bearer ${randomUUID()}` } : {}, body }, response);
    return response;
  }
  return { call, writes, foreign, childId, tenant, deliveries, failDelivery: () => { failDelivery = true; } };
}
test('only authenticated managers can set a password, scoped to their own house', async () => {
  const owner = setup();
  assert.equal((await owner.call(undefined, undefined, false)).statusCode, 401);
  assert.equal((await owner.call(owner.foreign)).statusCode, 404);
  assert.equal((await owner.call(owner.childId, { tenantId: randomUUID(), password: 'NovaSenha@2026' })).statusCode, 403);
  assert.deepEqual(owner.writes, []);
  const success = await owner.call();
  assert.equal(success.statusCode, 200);
  assert.equal(success.headers['Cache-Control'], 'private, no-store');
  assert.deepEqual(success.body, { success: true, delivery: { sent: true } });
  assert.equal(owner.deliveries.length, 1);
  assert.equal(owner.deliveries[0].filhoId, owner.childId);
  assert.equal(owner.deliveries[0].variables.senha_acesso, 'NovaSenha@2026');
  assert.equal(JSON.stringify(success.body).includes('NovaSenha@2026'), false);
  assert.equal(owner.writes[0].table, 'member_access_passwords');
  assert.equal(owner.writes[0].value.filho_id, owner.childId);
  assert.equal(await verifyMemberPassword('NovaSenha@2026', owner.writes[0].value.password_hash), true);
});
test('delivery failure keeps the saved password and reports the failure without exposing the secret', async () => {
  const fixture = setup(); fixture.failDelivery();
  const result = await fixture.call();
  assert.equal(result.body.success, true);
  assert.equal(result.body.delivery.sent, false);
  assert.equal(fixture.writes.length, 1);
  assert.doesNotMatch(JSON.stringify(result.body), /NovaSenha@2026/);
});
test('ordinary members and view-only delegates cannot change another member password', async () => {
  for (const kind of ['member','reader'] as const) {
    const fixture = setup(kind);
    assert.equal((await fixture.call()).statusCode, 403);
    assert.deepEqual(fixture.writes, []);
  }
  const manager = setup('manager');
  assert.equal((await manager.call()).statusCode, 200);
  assert.equal((await manager.call(manager.foreign)).statusCode, 404);
});
test('invalid passwords do not modify the member, CPF, auth user or credentials', async () => {
  const fixture = setup();
  assert.equal((await fixture.call(fixture.childId, { tenantId: fixture.tenant, password: '123456' })).statusCode, 400);
  assert.deepEqual(fixture.writes, []);
});

test('resend sends only the selected member a link without writing any password', async () => {
  for (const role of ['owner','manager'] as const) {
    const f = setup(role);
    const result = await f.call(f.childId, { tenantId: f.tenant, password: 'Ignored@123', login_url: 'https://evil.invalid' }, true, 'resend-access');
    assert.equal(result.statusCode, 200);
    assert.deepEqual(f.writes, []);
    assert.equal(f.deliveries.length, 1);
    assert.equal(f.deliveries[0].filhoId, f.childId);
    assert.deepEqual(f.deliveries[0].variables, {});
    assert.equal((await f.call(f.foreign, {tenantId:f.tenant}, true, 'resend-access')).statusCode,404);
  }
});
test('resend rejects unauthenticated users, ordinary members and read-only delegates', async () => {
  const f = setup();
  assert.equal((await f.call(f.childId, {}, false, 'resend-access')).statusCode,401);
  for (const role of ['member','reader'] as const) {
    const f = setup(role);
    assert.equal((await f.call(f.childId, {tenantId:f.tenant}, true, 'resend-access')).statusCode,403);
    assert.deepEqual(f.deliveries, []); assert.deepEqual(f.writes, []);
  }
});
test('failed resend reports failure and leaves passwords untouched', async () => {
  const f = setup(); f.failDelivery();
  const result = await f.call(f.childId, { tenantId:f.tenant }, true, 'resend-access');
  assert.equal(result.statusCode,502); assert.equal(result.body.success,false);
  assert.deepEqual(f.writes, []);
});
