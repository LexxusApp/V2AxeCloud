import { monthlyAmountOnDate, type MonthlyLateFee } from './manualFinance.js';

export type ReceiptStatus = 'em_analise' | 'aceito' | 'rejeitado' | 'encerrado';
export type ReceiptAnalysis = {
  valor?: number | null; data?: string | null; cpf_pagador?: string | null;
  beneficiario?: string | null; id_transacao?: string | null;
  estado_pagamento?: 'concluido' | 'agendado' | 'cancelado' | 'indeterminado';
};
export type ReceiptReview = {
  id: string; financeiro_id: string; filho_id: string; nome?: string;
  status: ReceiptStatus; created_at: string; decided_at: string | null; decision_reason: string | null;
  analysis_status: 'manual' | 'pendente' | 'concluida' | 'indisponivel'; analysis: ReceiptAnalysis; alerts: string[];
  submitted_value: number; valor_atual?: number; competencia?: string; approved_fields?: Record<string, unknown> | null;
  mensalidade_multa?: MonthlyLateFee | null;
  legacy?: boolean; mime_type?: string;
};
export function receiptAmountOnDate(row: ReceiptReview, date: string): number {
  const amount = row.valor_atual ?? row.submitted_value;
  if (row.status !== 'em_analise' || !date) return amount;
  return monthlyAmountOnDate(amount, row.competencia, row.mensalidade_multa, date);
}

export const receiptStatusLabel: Record<ReceiptStatus,string> = {
  em_analise:'Aguardando análise do zelador',aceito:'Pagamento confirmado',rejeitado:'Comprovante rejeitado',encerrado:'Mensalidade encerrada por outra via',
};
export function readReceiptPage(body:any):{data:ReceiptReview[];next_cursor:string|null;pending_count:number;open_financeiro_ids:string[]}{
  if(!body||!Array.isArray(body.data)||!Array.isArray(body.open_financeiro_ids)||body.open_financeiro_ids.some((id:unknown)=>typeof id!=='string')
    ||!Number.isSafeInteger(body.pending_count)||body.pending_count<0||(body.next_cursor!=null&&typeof body.next_cursor!=='string')
    ||body.data.some((row:any)=>!row||typeof row.id!=='string'||typeof row.financeiro_id!=='string'||!Object.hasOwn(receiptStatusLabel,row.status)
      ||!Array.isArray(row.alerts)||row.alerts.some((alert:unknown)=>typeof alert!=='string')||!row.analysis||typeof row.analysis!=='object'||Array.isArray(row.analysis)
      ||!Number.isFinite(Date.parse(row.created_at))||!Number.isFinite(Number(row.submitted_value))))throw Error('O servidor não retornou uma lista válida de comprovantes. Tente atualizar novamente.');
  return {...body,next_cursor:body.next_cursor||null};
}
export function receiptMoneyCents(value: unknown): number {
  const text=String(value??'').trim().replace(',','.');
  if(!/^\d+(\.\d{1,2})?$/.test(text))throw Error('Informe um valor válido, com até duas casas decimais.');
  const number=Number(text),cents=Math.round(number*100);
  if(!Number.isSafeInteger(cents)||cents<=0||cents>999999999999)throw Error('Informe um valor válido.');
  return cents;
}
export function validateReceiptDecision(body: Record<string,unknown>, dueValue: unknown, _needsReason: boolean, today: string) {
  const cents=receiptMoneyCents(body.valor);
  if(cents!==receiptMoneyCents(dueValue))throw Error('O valor recebido deve corresponder ao total integral da mensalidade.');
  const date=String(body.data_pagamento||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>today)throw Error('Informe a data efetiva do pagamento, sem data futura.');
  const reason=String(body.motivo||'').trim();
  if(body.confirmo_recebimento!==true)throw Error('Confirme o recebimento na conta do terreiro.');
  if(reason.length>500)throw Error('Use até 500 caracteres na observação.');
  return {valor:cents/100,data_pagamento:date,motivo:reason,confirmo_recebimento:true,canal:'app'};
}

/** Defaults are the exact charge amount and today's receipt confirmation date. */
export function receiptConfirmationDefaults(row: ReceiptReview, today: string) {
  return {valor:String(receiptAmountOnDate(row,today)),data_pagamento:today,motivo:'',confirmo_recebimento:false};
}

export function receiptNeedsJustification(row: Pick<ReceiptReview, 'alerts' | 'analysis_status'>): boolean {
  return (row.alerts || []).length > 0 || row.analysis_status === 'pendente' || row.analysis_status === 'indisponivel';
}
