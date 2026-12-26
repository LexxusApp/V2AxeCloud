import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hashMemberPassword, verifyMemberPassword, setMemberAccessPassword, findMemberByAccessPassword, memberIdentifierMatches, memberPasswordForDelivery } from '../api/lib/memberAccessPassword';
import { resolveFilhoCredentials } from '../api/lib/filhoLoginRoute';
import { buildContaAtivaComponents, buildWhatsAppAuditMessage } from '../api/lib/whatsappMetaCloud';
import { configureWhatsAppDeliveryTracking, beginWhatsAppDelivery } from '../api/lib/whatsappDeliveryTracking';

const password = 'MinhaCasa@2026';
const child = { id: 'a1b2c3d4-1111-4111-8111-111111111111', nome: 'Membro', cpf: null, email: 'membro@example.com', whatsapp_phone: '11987654321', data_entrada: '2021-03-10', user_id: randomUUID() };
function database(children: any[], credentials: any[] = []) {
  const writes: any[] = [];
  const db: any = {
    rpc: async (name: string) => ({ data: name === 'find_members_for_password_login' ? children : [], error: null }),
    from(table: string) {
      let rows = table === 'member_access_passwords' ? credentials : children;
      const q: any = {
        select: () => q, ilike: (_key: string, value: string) => { rows = rows.filter(row => String(row.email).toLowerCase() === value.toLowerCase()); return q; },
        eq: (key: string, value: any) => { rows = rows.filter(row => row[key] === value); return q; },
        in: (key: string, values: any[]) => { rows = rows.filter(row => values.includes(row[key])); return q; },
        maybeSingle: async () => ({ data: rows[0] || null, error: null }),
        upsert: async (row: any) => { writes.push({ table, row }); return { error: null }; },
        then: (resolve: any) => resolve({ data: rows, error: null }),
      }; return q;
    },
  };
  return { db, writes };
}
test('zeladoria saves a salted hash; correct password works, wrong password does not', async () => {
  const { db, writes } = database([]);
  await setMemberAccessPassword(db, child.id, password);
  const stored = writes[0].row.password_hash;
  assert.equal(stored.includes(password), false);
  assert.equal(await verifyMemberPassword(password, stored), true);
  assert.equal(await verifyMemberPassword('OutraSenha@2026', stored), false);
  assert.notEqual(await hashMemberPassword(password), stored);
  for (const weak of ['123456', 'senhafraca', 'A'.repeat(129), 'Senha ComEspacos@2026', undefined])
    await assert.rejects(setMemberAccessPassword(db, child.id, weak as any));
  assert.equal(writes.length, 1);
});
test('member without CPF authenticates with email, complete phone or registration', async () => {
  const hash = await hashMemberPassword(password);
  const { db } = database([child], [{ filho_id: child.id, password_hash: hash }]);
  for (const identifier of [child.email.toUpperCase(), '+55 (11) 98765-4321', 'AXC-2021-A1B2', 'axc2021a1b2', child.id])
    assert.equal((await resolveFilhoCredentials(db, identifier, password)).child?.id, child.id);
  for (const identifier of ['outra@example.com', '21987654321', 'AXC-2020-A1B2', randomUUID()])
    assert.equal(await findMemberByAccessPassword(db, identifier, password), null);
  assert.equal(await findMemberByAccessPassword(db, child.email, 'ErradaSenha@2026'), null);
});
test('shared identifiers never pick another house silently', async () => {
  const other = { ...child, id: randomUUID() };
  const hash = await hashMemberPassword(password);
  const entries = [{ filho_id: child.id, password_hash: hash }, { filho_id: other.id, password_hash: hash }];
  assert.equal(await findMemberByAccessPassword(database([child, other], entries).db, child.email, password), null);
  entries[1].password_hash = await hashMemberPassword('Diferente@2026');
  assert.equal((await findMemberByAccessPassword(database([child, other], entries).db, child.email, password))?.id, child.id);
  assert.equal(await findMemberByAccessPassword(database(Array(21).fill(child), entries).db, child.email, password), null);
});
test('existing CPF login stays valid and does not read or overwrite new credentials', async () => {
  const legacy = { ...child, cpf: '98765432100' };
  const { db, writes } = database([legacy]);
  const originalFrom = db.from;
  db.from = (table: string) => { assert.equal(table, 'filhos_de_santo'); return originalFrom(table); };
  assert.equal((await resolveFilhoCredentials(db, child.email, '987654')).child?.user_id, child.user_id);
  assert.equal((await resolveFilhoCredentials(db, child.email, '876543')).child, null);
  assert.deepEqual(writes, []);
  assert.equal((await resolveFilhoCredentials(database([child]).db, child.email, '987654')).child, null);
});
test('phone must match DDD and registration must match entry year', () => {
  assert.equal(memberIdentifierMatches(child, '21987654321'), false);
  assert.equal(memberIdentifierMatches(child, 'AXC-2025-A1B2'), false);
  assert.equal(memberIdentifierMatches(child, 'membro%@example.com'), false);
});
test('CPF phone login falls back when the optional telefone column is absent', async () => {
  const queries: string[] = [];
  const db: any = { from() { let selected = ''; const q: any = {
    select(value: string) { selected = value; queries.push(value); return q; },
    or() { return q; },
    then(resolve: any) { resolve(selected.includes(', telefone,')
      ? { data: null, error: { code: '42703', message: 'column telefone does not exist' } }
      : { data: [{ ...child, cpf: '98765432100' }], error: null }); },
  }; return q; } };
  assert.equal((await resolveFilhoCredentials(db, child.whatsapp_phone, '987654')).child?.id, child.id);
  assert.equal(queries.length, 2);
});
test('access messages for a personal password do not instruct members to use CPF', () => {
  const previous = process.env.WA_META_TEMPLATE_DADOS_ACESSO;
  try {
    for (const template of ['conta_membro_cadastro_axc','conta_membro_portal_axc','acesso_membro_guia_axecloud']) {
      process.env.WA_META_TEMPLATE_DADOS_ACESSO = template;
      const variables = { filho_login_id: 'AXC-2021-A1B2', senha_personalizada: 1, senha_acesso: password };
      const text = JSON.stringify(buildContaAtivaComponents('Membro', 'Casa', variables));
      assert.ok(text.includes(password));
      assert.doesNotMatch(text, /CPF/);
      assert.doesNotMatch(buildWhatsAppAuditMessage('dados_acesso', variables, 'Membro', 'Casa'), /MinhaCasa@2026/);
    }
  } finally {
    if (previous === undefined) delete process.env.WA_META_TEMPLATE_DADOS_ACESSO;
    else process.env.WA_META_TEMPLATE_DADOS_ACESSO = previous;
  }
});
test('only the saved current password can be sent to the member', async () => {
  const stored = await hashMemberPassword(password);
  const { db } = database([], [{ filho_id: child.id, password_hash: stored }]);
  assert.equal(await memberPasswordForDelivery(db, child.id, password), password);
  await assert.rejects(memberPasswordForDelivery(db, child.id, 'OutraSenha@2026'));
  await assert.rejects(memberPasswordForDelivery(db, child.id, undefined));
});
test('credential templates do not persist their plaintext payload in delivery tracking', async () => {
  const inserts: any[] = [];
  const sb: any = { from() { const q: any = {
    insert(value: any) { inserts.push(value); return q; }, select() { return q; },
    single: async () => ({ data: { id: randomUUID(), status: 'queued' }, error: null }),
    then(resolve: any) { resolve({ error: null }); },
  }; return q; } };
  configureWhatsAppDeliveryTracking(sb);
  try {
    await beginWhatsAppDelivery({ recipientPhone: '5511987654321', source: 'dados_acesso', messageKind: 'template',
      templateName: 'conta_membro_cadastro_axc', startImmediately: false,
      requestPayload: { components: buildContaAtivaComponents('Membro','Casa',{ senha_personalizada: 1, senha_acesso: password }) } });
    const row = inserts.find(value => value.request_payload);
    assert.equal(row.request_payload.redacted, true);
    assert.equal(JSON.stringify(inserts).includes(password), false);
  } finally { configureWhatsAppDeliveryTracking(null as any); }
});
test('member screens hide the legacy document and member edits omit it from write payloads', () => {
  for (const file of ['design-systems/menu-local-20261029/MembersPage.tsx','src/views/Children.tsx',
    'src/components/child-profile/ChildProfileEditModal.tsx','src/components/child-profile/ChildProfileV3View.tsx',
    'src/views/InstrucoesUsoPage.tsx','src/components/MemberPasswordForm.tsx']) {
    assert.doesNotMatch(readFileSync(file,'utf8'), />CPF|CPF completo|CPF registrado|CPF não|CPF é opcional|6 primeiros dígitos/);
  }
  const login = readFileSync('src/views/Login.tsx','utf8');
  assert.match(login, /placeholder="Senha"/);
  assert.doesNotMatch(login, /Já entra com CPF|6 primeiros dígitos|Definida pela zeladoria/);
  assert.doesNotMatch(readFileSync('design-systems/menu-local-20261029/remote/writers.ts','utf8'), /cpf:member\.cpf/);
});
test('new secrets have no browser role grants, and migration does not alter existing sessions or members', () => {
  const sql = readFileSync('supabase/migrations/20261117190000_member_access_passwords.sql', 'utf8');
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on public.member_access_passwords from public, anon, authenticated/);
  assert.doesNotMatch(sql, /update\s+(auth\.|public\.filhos_de_santo)/i);
});
