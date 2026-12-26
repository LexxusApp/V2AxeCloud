import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveFilhoHouseRefs } from './tenantAccess.js';
import { readActiveDelegation } from './delegatedAccess.js';
import { grantAllows } from '../../lib/delegatedPolicy.js';

export async function canAccessEfiMonthlyCharge(sb: SupabaseClient, user: {id:string;email?:string}, tenantId: string, debtId: string, managing = false) {
  const {data:debt,error} = await sb.from('financeiro').select('id,tenant_id,filho_id,categoria,tipo,status').eq('id',debtId).eq('tenant_id',tenantId).maybeSingle();
  if (error) throw error;
  if (!debt || debt.categoria !== 'Mensalidade' || debt.tipo !== 'entrada') return false;
  if (user.id === tenantId) return true;
  const child = await resolveFilhoHouseRefs(sb,user,tenantId);
  if (child?.id === debt.filho_id) {
    const {data:current,error:childError} = await sb.from('filhos_de_santo').select('status').eq('id',child.id).maybeSingle();
    if (childError) throw childError;
    if (['ativo','active'].includes(String(current?.status || '').toLowerCase())) return true;
  }
  if (!managing) return false;
  const delegation = await readActiveDelegation(sb,user.id,tenantId);
  return !!delegation && grantAllows(delegation.permissoes,'finance','gerenciar');
}
