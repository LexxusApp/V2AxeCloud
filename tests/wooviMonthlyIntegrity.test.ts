import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWooviMensalidadePix,
  settleWooviMensalidadeAndWithdraw,
  WOOVI_PILOT_TENANT_ID as house,
} from '../api/lib/wooviMensalidadePilot.ts';

test('woovi não quita sem confirmação bancária e dispara saque imediato quando pago', async () => {
  process.env.WOOVI_APP_ID = 'Q2xpZW50X0lkX3Rlc3RfMTIzNDU2Nzg5MA==';
  const calls: any[] = [];
  const inserted: any[] = [];

  const sb: any = {
    rpc: async (name: string, args: any) => {
      calls.push({ name, args });
      return { data: { id: '30000000-0000-4000-8000-000000000001', filhoId: '20000000-0000-4000-8000-000000000001', valor: 5, replayed: false }, error: null };
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
      upsert: async (row: any) => {
        inserted.push(row);
        return { error: null };
      },
      insert: async (rows: any[]) => {
        inserted.push(...rows);
        return { error: null };
      },
    }),
  };

  const memberEvent = {
    tenant_id: house,
    amount_cents: 500,
    payload: {
      mensalidadeId: '30000000-0000-4000-8000-000000000001',
      subaccountPixKey: '+5511920033501',
      splitValueCents: 415,
    },
  };

  // 1. Não quita se cobrança ainda estiver ativa
  const unpaid = await settleWooviMensalidadeAndWithdraw({
    supabaseAdmin: sb,
    txid: 'axe-m-test-1',
    memberEvent,
    verifiedCharge: {
      correlationID: 'axe-m-test-1',
      transactionID: 'tx1',
      status: 'ACTIVE',
      paid: false,
      expired: false,
      valueCents: 500,
      paidAt: '',
      brCode: '',
      endToEndId: '',
      raw: {},
    },
  });
  assert.equal(unpaid.success, false);
  assert.equal(calls.length, 0);

  // 2. Não quita se valor divergir
  const mismatch = await settleWooviMensalidadeAndWithdraw({
    supabaseAdmin: sb,
    txid: 'axe-m-test-1',
    memberEvent,
    verifiedCharge: {
      correlationID: 'axe-m-test-1',
      transactionID: 'tx1',
      status: 'COMPLETED',
      paid: true,
      expired: false,
      valueCents: 400,
      paidAt: '2026-12-03T18:00:00Z',
      brCode: '',
      endToEndId: 'E123456',
      raw: {},
    },
  });
  assert.equal(mismatch.success, false);
  assert.equal(calls.length, 0);

  // 3. Quita via confirmar_mensalidade_woovi quando confirmado (sem chamar rede real: mock fetch para withdraw)
  const originalFetch = globalThis.fetch;
  let withdrawUrl = '';
  globalThis.fetch = (async (url: string) => {
    withdrawUrl = String(url);
    return new Response(JSON.stringify({ withdraw: { status: 'CONFIRMED', value: 415 } }), { status: 200 });
  }) as any;

  try {
    const ok = await settleWooviMensalidadeAndWithdraw({
      supabaseAdmin: sb,
      txid: 'axe-m-test-1',
      memberEvent,
      verifiedCharge: {
        correlationID: 'axe-m-test-1',
        transactionID: 'tx1',
        status: 'COMPLETED',
        paid: true,
        expired: false,
        valueCents: 500,
        paidAt: '2026-12-03T18:00:00Z',
        brCode: '',
        endToEndId: 'E123456',
        raw: {},
      },
    });
    assert.equal(ok.success, true);
    assert.equal(calls[0].name, 'confirmar_mensalidade_woovi');
    assert.equal(calls[0].args.p_valor, 5);
    assert.equal(calls[0].args.p_e2e, 'E123456');
    assert.match(withdrawUrl, /\/subaccount\/%2B5511920033501\/withdraw$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('woovi reserva tarifa de pix in e de saque no split ao criar cobrança', async () => {
  process.env.WOOVI_APP_ID = 'Q2xpZW50X0lkX3Rlc3RfMTIzNDU2Nzg5MA==';
  let capturedChargeBody: any = null;
  const sb: any = {
    from: (table: string) => {
      if (table === 'financeiro') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: '30000000-0000-4000-8000-000000000002',
                    tenant_id: house,
                    valor: 5,
                    status: 'pendente',
                    descricao: 'Mensalidade - Teste',
                    data_vencimento: '2099-12-10',
                    filho_id: '20000000-0000-4000-8000-000000000002',
                    categoria: 'Mensalidade',
                    tipo: 'entrada',
                    mensalidade_multa: null,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'payment_webhook_events') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    eq: () => ({
                      order: () => ({ limit: async () => ({ data: [], error: null }) }),
                    }),
                  }),
                }),
              }),
            }),
          }),
          upsert: async () => ({ error: null }),
        };
      }
      if (table === 'configuracoes_pix') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { chave_pix: '11920033501', tipo_chave: 'celular', nome_beneficiario: 'Piloto' },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { nome: 'Filho' }, error: null }) }) }),
      };
    },
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/subaccount')) {
      return new Response(JSON.stringify({ subAccount: { pixKey: '+5511920033501' } }), { status: 200 });
    }
    if (u.endsWith('/charge')) {
      capturedChargeBody = JSON.parse(String(init?.body || '{}'));
      return new Response(JSON.stringify({ brCode: '000201010212' }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as any;

  try {
    const created = await createWooviMensalidadePix({
      supabaseAdmin: sb,
      tenantId: house,
      mensalidadeId: '30000000-0000-4000-8000-000000000002',
    });
    assert.equal(created.success, true);
    assert.equal(capturedChargeBody.value, 500);
    assert.equal(capturedChargeBody.splits[0].value, 315);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
