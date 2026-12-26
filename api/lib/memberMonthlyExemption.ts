import type {SupabaseClient} from '@supabase/supabase-js';
export function isMonthlyCollectionMessage(tipo: string): boolean {
  return ['mensalidade','mensalidade_pendente','mensalidade_disponivel','mensalidade_vence_hoje'].includes(String(tipo).trim().toLowerCase());
}
export async function assertMemberMonthlyCollectionAllowed(sb: SupabaseClient, tipo: string, childId?: string | null): Promise<void> {
  if (!isMonthlyCollectionMessage(tipo) || !childId) return;
  const {data,error}=await sb.from('filhos_de_santo').select('mensalidade_isento').eq('id',childId).maybeSingle();
  if(error) throw error;
  if(!data || data.mensalidade_isento===true) throw Object.assign(new Error('Membro isento de mensalidade. Cobrança não enviada.'),{statusCode:409,code:'MEMBER_MONTHLY_EXEMPT'});
}
