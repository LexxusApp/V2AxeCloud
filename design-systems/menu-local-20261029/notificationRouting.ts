const notificationTabs=new Set(['children','dashboard','calendar','financial','financial-mensalidades','obligations','library','mural','chat']);
export function notificationTab(row:any){
  const direct=String(row.link||'').trim().replace(/^.*#/,'').replace(/^\//,'');
  if(notificationTabs.has(direct))return direct;
  const kind=String(row.tipo||'');
  if(kind==='membro_autocadastro')return 'children';
  return /bibliotec/i.test(kind)?'library':/gira/i.test(kind)?'calendar':/financeir|mensal/i.test(kind)?'financial-mensalidades':/obrig|preceito/i.test(kind)?'obligations':'dashboard';
}
export function notificationTitle(row:any){
  if(String(row.titulo||'').trim())return String(row.titulo).trim();
  const kind=String(row.tipo||'');
  if (kind === 'membro_autocadastro') return 'Novo membro na corrente';
  if (kind === 'gira_presenca_confirmada') return 'Presença confirmada na gira';
  if (kind === 'gira_presenca_solicitada') return 'Pedido de presença na gira';
  return /bibliotec/i.test(kind)?'Nova atividade na Biblioteca':/preceito|orienta/i.test(kind)?'Pedido de orientação':/gira/i.test(kind)?'Atualização de gira':/financeir|mensal/i.test(kind)?'Atualização financeira':'Novo aviso da casa';
}
