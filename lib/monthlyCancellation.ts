/** Cancelled charges reserve their original month so automatic sync cannot recreate them. */
export function cancelledMonthlyInPeriod(row:Record<string,any>,start:string,end:string):boolean {
 const due=String(row.data_vencimento||row.data||'').slice(0,10);
 return String(row.categoria||'').toLowerCase()==='mensalidade'
  && String(row.status||'').trim().toLowerCase()==='cancelado'
  && /^\d{4}-\d{2}-\d{2}$/.test(due) && due>=start && due<=end;
}
