import type { Express } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireAuthOrRespond } from './requireAuth.js';
import { assertZeladorTenantAccess, normalizeQueryTenantId, resolveLeaderId } from './tenantAccess.js';
import { readActiveDelegation } from './delegatedAccess.js';
import { grantAllows } from '../../lib/delegatedPolicy.js';
import { buildManualFinanceEntry } from '../../lib/manualFinance.js';

export async function canDeleteFinanceEntry(
  sb: SupabaseClient,
  userId: string,
  row: { tenant_id?: string | null; lider_id?: string | null; categoria?: string | null },
  requestedTenant?: string,
): Promise<boolean> {
  const refs = [...new Set([row.tenant_id, row.lider_id].filter((id): id is string => Boolean(id)))];
  const houses = new Set(await Promise.all(refs.map(id => resolveLeaderId(sb, id))));
  if (houses.size !== 1) return false;
  const [house] = houses;
  if (requestedTenant && await resolveLeaderId(sb, requestedTenant) !== house) return false;
  const grant = await readActiveDelegation(sb, userId, house);
  if (grant) {
    const category = String(row.categoria || '').trim().toLowerCase();
    return grantAllows(grant.permissoes, 'finance', 'gerenciar') &&
      !['mensalidade', 'cantina', 'loja'].includes(category);
  }
  return assertZeladorTenantAccess(sb, userId, house);
}

export function registerManualFinanceRoutes(app: Express, { supabaseAdmin }: { supabaseAdmin: any }) {
  app.post('/api/transactions', async (req, res) => {
    const user = await requireAuthOrRespond(supabaseAdmin, req, res);
    if (!user) return;
    const tenantId = normalizeQueryTenantId(req.body?.tenantId);
    if (!tenantId) return res.status(400).json({ error: 'Selecione o terreiro do lançamento.' });
    if (!(await assertZeladorTenantAccess(supabaseAdmin, user.id, tenantId))) return res.status(403).json({ error: 'Acesso negado.' });
    let payload;
    try {
      const input = req.body || {};
      // The database applies the fee using the payment or statement date.
      // Keep the original request stable even if the client retries after midnight.
      payload = buildManualFinanceEntry(input, String(input.data || ''));
    }
    catch (error) { return res.status(400).json({ error: (error as Error).message }); }
    const requestId = String(req.body?.requestId || '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) return res.status(400).json({ error: 'Atualize a página e tente novamente para identificar o lançamento.' });
    try {
      const { data, error } = await supabaseAdmin.rpc('registrar_lancamento_manual', { p_actor: user.id, p_tenant: tenantId, p_request: requestId, p_payload: payload });
      if (error) {
        const code = String(error.code || '');
        if (['23505','22023','42501'].includes(code)) return res.status(code === '23505' ? 409 : code === '42501' ? 403 : 400).json({ error: error.message });
        throw error;
      }
      const row = Array.isArray(data) ? (data.length === 1 ? data[0] : null) : data;
      if (!row?.id) throw new Error('Registro não confirmado pelo banco.');
      return res.status(201).json({ data: row });
    } catch (error) {
      console.error('[manual finance]', error);
      return res.status(500).json({ error: 'Não foi possível salvar o lançamento. Seus dados continuam no formulário; tente novamente.' });
    }
  });
}
