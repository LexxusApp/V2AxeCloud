import{cleanManualDescription}from'../../design-systems/menu-local-20261029/remote/readModels.js';
import type{SupabaseClient}from'@supabase/supabase-js';
import{countsTowardSaldo,normalizeMovimentoTipo,parseFinanceiroDataRef}from'../../src/lib/financeiroSaldo.js';
import{brazilFinancialToday}from'../../src/lib/financialOverview.js';
import{ReportError,validReportDate,type ReportKind,type ReportRequest}from'../../lib/reports.js';
export type ReportRow=Record<string,any>;
export type ReportSection={title:string;headers:string[];widths:number[];rows:string[][]};
export type ReportModel={title:string;house:string;houseDetails?:string[];subtitle:string;reserved:boolean;landscape:boolean;sections:ReportSection[]};
export const reportText=(v:unknown)=>v==null?'':String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
const normalize=(v:unknown)=>reportText(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
export const reportDate=(v:unknown)=>{const s=reportText(v);const m=s.match(/^(\d{4})-(\d{2})-(\d{2})/);return m?`${m[3]}/${m[2]}/${m[1]}`:s||'Não informado';};
export const reportMoney=(c:number)=>(c/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const dataError=()=>new ReportError(422,'Há um registro com valor ou data inválida. Revise o financeiro antes de gerar o relatório.');
function cashDate(row:ReportRow){const raw=reportText(row.data_pagamento||row.data);if(/^\d{4}-\d{2}-\d{2}/.test(raw)){if(!validReportDate(raw.slice(0,10)))throw dataError();return raw.slice(0,10);}const date=parseFinanceiroDataRef(row);if(!date)throw dataError();if(!raw)return brazilFinancialToday(date);return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;}
function cents(row:ReportRow){const n=Number(row.valor);if(!Number.isFinite(n)||n<0||!Number.isSafeInteger(Math.round(n*100)))throw dataError();return Math.round(n*100);}
function live(row:ReportRow){return !['excluido','excluído','cancelado','cancelada','rejeitado','rejeitada'].includes(normalize(row.status));}
function memberStatus(row:ReportRow){return /inativ/.test(normalize(row.status))?'Inativo':/pendent/.test(normalize(row.status))?'Pendente':'Ativo';}
function missing(row:ReportRow){return !row.data_nascimento||!row.whatsapp_phone;}
function memberRef(row:ReportRow){return row.filho_id||String(row.descricao||'').match(/\(ID:([0-9a-f-]{36})\)/i)?.[1]||'';}
export function obligationMember(row:ReportRow):string{
 const ids=[row.filho_id,row.child_id,String(row.descricao||'').match(/FILHO_ID:([0-9a-f-]{36})/i)?.[1]].filter(Boolean).map(v=>String(v).toLowerCase());
 if(new Set(ids).size>1)throw new ReportError(409,'O vínculo de uma obrigação precisa ser revisado antes da impressão.');
 return ids[0]||'';
}
export function obligationDescription(row:ReportRow){return reportText(row.descricao).split('=== METADADOS ===')[0].replace(/FILHO_ID:[0-9a-f-]{36}/ig,'').trim();}
export function obligationStatus(row:ReportRow){const status=normalize(row.status_confirmacao);return /cancel/.test(status)?'Cancelada':/conclu|confirmad/.test(status)?'Concluída':String(row.data||'').slice(0,10)<brazilFinancialToday()?'Em atraso':'Programada';}
export function reportNotes(raw:unknown):string[][]{
 const text=reportText(raw).trim();if(!text)return [];
 try{const parsed=typeof raw==='object'?raw:JSON.parse(text);if(parsed===null||typeof parsed!=='object')return [['Notas anteriores','Não informado',text]];const items=Array.isArray(parsed)?parsed:[parsed];const notes=items.filter(v=>v&&typeof v==='object'&&(typeof v.content==='string'||typeof v.text==='string')).map(v=>[reportText(v.title)||'Anotação',reportDate(v.createdAt||v.date),reportText(v.content??v.text)]);return notes.length?notes:[['Formato anterior','Não informado','Registro em formato antigo. Consulte esta anotação no sistema.']];}catch{return [['Notas anteriores','Não informado',text]];}
}
export function filterReportMembers(members:ReportRow[],request:ReportRequest,finance:ReportRow[]=[]){
 const f=request.filters||{},needle=normalize(f.query),debt=new Set(finance.filter(r=>live(r)&&!countsTowardSaldo(r)&&normalize(r.categoria)==='mensalidade').map(memberRef));
 const result=members.filter(m=>{
  if(needle&&!normalize(`${m.nome||''} ${m.registro||m.matricula||''} ${m.cargo||''}`).includes(needle))return false;
  switch(f.memberFilter||'all'){case'active':return memberStatus(m)==='Ativo';case'inactive':return memberStatus(m)==='Inativo';case'status-pending':return memberStatus(m)==='Pendente';case'debt':return debt.has(m.id);case'app':return !m.user_id;case'data':return missing(m);case'birthday':return String(m.data_nascimento||'').slice(5,7)===brazilFinancialToday().slice(5,7);default:return true;}
 });
 return result.sort((a,b)=>f.sort==='recent'?(String(b.data_entrada||b.created_at||'').localeCompare(String(a.data_entrada||a.created_at||''))||String(a.nome||'').localeCompare(String(b.nome||''),'pt-BR')):f.sort==='attention'?(Number(!b.user_id)+Number(debt.has(b.id))-Number(!a.user_id)-Number(debt.has(a.id))||String(a.nome||'').localeCompare(String(b.nome||''),'pt-BR')):String(a.nome||'').localeCompare(String(b.nome||''),'pt-BR'));
}
export function financialReport(rows:ReportRow[],start:string,end:string):ReportSection[]{
 let opening=0,income=0,expense=0;const entries:ReportRow[]=[],pending:ReportRow[]=[],categories=new Map<string,{income:number;expense:number}>();
 for(const row of rows){if(!live(row))continue;const amount=cents(row),kind=normalizeMovimentoTipo(row.tipo);if(kind==='outro')throw dataError();
  if(!countsTowardSaldo(row)){const due=reportText(row.data_vencimento||row.data).slice(0,10);if(!validReportDate(due))throw dataError();if(due>=start&&due<=end)pending.push({...row,_date:due,_cents:amount,_kind:kind});continue;}
  const date=cashDate(row),signed=kind==='entrada'?amount:-amount;if(date<start)opening+=signed;else if(date<=end){if(kind==='entrada')income+=amount;else expense+=amount;const cat=String(row.categoria||'Sem categoria'),total=categories.get(cat)||{income:0,expense:0};if(kind==='entrada')total.income+=amount;else total.expense+=amount;categories.set(cat,total);entries.push({...row,_date:date,_cents:amount,_kind:kind});}
 }
 const order=(a:ReportRow,b:ReportRow)=>a._date.localeCompare(b._date)||String(a.id).localeCompare(String(b.id));entries.sort(order);pending.sort(order);
 return [{title:'Resumo do caixa',headers:['Saldo inicial','Entradas','Saídas','Saldo final'],widths:[1,1,1,1],rows:[[opening,income,expense,opening+income-expense].map(reportMoney)]},
 {title:'Resumo por categoria',headers:['Categoria','Entradas','Saídas'],widths:[3,1,1],rows:[...categories.entries()].sort(([a],[b])=>a.localeCompare(b,'pt-BR')).map(([name,v])=>[name,reportMoney(v.income),reportMoney(v.expense)])},
 {title:'Lançamentos confirmados no período',headers:['Data efetiva','Descrição','Categoria','Movimento','Valor'],widths:[1,3,1.5,1,1.2],rows:entries.map(r=>[reportDate(r._date),cleanManualDescription(r.descricao),reportText(r.categoria),r._kind==='entrada'?'Entrada':'Saída',reportMoney(r._cents)])},
 {title:'Pendências por vencimento — não compõem o caixa',headers:['Vencimento','Descrição','Categoria','Situação','Valor'],widths:[1,3,1.5,1,1.2],rows:pending.map(r=>[reportDate(r._date),cleanManualDescription(r.descricao),reportText(r.categoria),r._kind==='entrada'?'A receber':'A pagar',reportMoney(r._cents)])}];
}
export function reportHouseDetails(house:ReportRow,directory:ReportRow={}){
 const clean=(value:unknown)=>reportText(value).replace(/\s+/g,' ').trim();
 const location=[directory.bairro||house.bairro_publico,[directory.cidade||house.cidade_publica,directory.estado||house.estado_publico].map(clean).filter(Boolean).join(' / ')].map(clean).filter(Boolean).join(' · ');
 const rawPhone=clean(directory.telefone||house.whatsapp_publico),digits=rawPhone.replace(/\D/g,''),local=digits.startsWith('55')&&digits.length>11?digits.slice(2):digits;
 const phone=/^\d{10,11}$/.test(local)?`(${local.slice(0,2)}) ${local.slice(2,-4)}-${local.slice(-4)}`:rawPhone;
 return [clean(directory.endereco),location,phone?`Contato: ${phone}`:''].filter(Boolean);
}
export function buildReportModel(kind:ReportKind,request:ReportRequest,house:ReportRow,members:ReportRow[],obligations:ReportRow[],finance:ReportRow[],directory:ReportRow={}):ReportModel{
 const options=request.options||{},model:ReportModel={title:'',house:reportText(house.nome_terreiro||directory.nome||house.nome||'Casa de axé'),houseDetails:reportHouseDetails(house,directory),subtitle:'',reserved:!!options.includeNotes,landscape:kind==='filhos'||kind==='financeiro',sections:[]};
 if(kind==='filhos'){
  const rows=filterReportMembers(members,request,finance),f=request.filters||{};model.title='Relação de filhos';const labels:Record<string,string>={all:'Todos',active:'Ativos',inactive:'Inativos','status-pending':'Cadastro pendente',debt:'Mensalidade pendente',app:'Sem app',data:'Cadastro incompleto',birthday:'Aniversários'};model.subtitle=`Filtro: ${labels[f.memberFilter||'all']}${f.query?` · Busca: ${f.query}`:''} · ${rows.length} registros`;
  model.sections=[{title:'Corrente da casa',headers:['Nome','Matrícula','Cargo','Situação','Entrada',...(options.includePhone?['Telefone']:[]),...(options.includeEmail?['E-mail']:[])],widths:[3,1.2,1.5,1,1.2,...(options.includePhone?[1.5]:[]),...(options.includeEmail?[2.2]:[])],rows:rows.map(m=>[reportText(m.nome),reportText(m.registro||m.matricula),reportText(m.cargo),memberStatus(m),reportDate(m.data_entrada||m.created_at),...(options.includePhone?[reportText(m.whatsapp_phone||m.telefone)]:[]),...(options.includeEmail?[reportText(m.email)]:[])])}];
 }else if(kind==='financeiro'){model.title='Relatório financeiro';model.subtitle=`Período: ${reportDate(request.filters!.start)} a ${reportDate(request.filters!.end)} · Regime de caixa`;model.sections=financialReport(finance,request.filters!.start!,request.filters!.end!);
 }else if(kind==='ficha-filho'){
  const m=members.find(r=>r.id===request.id);if(!m)throw new ReportError(404,'Membro não encontrado nesta casa.');model.title='Ficha individual';model.subtitle=reportText(m.nome);
  model.sections=[{title:'Dados cadastrais',headers:['Campo','Informação'],widths:[1,3],rows:[['Nome',m.nome],['Matrícula',m.registro||m.matricula],['Cargo',m.cargo],['Situação',memberStatus(m)],['Entrada na casa',reportDate(m.data_entrada||m.created_at)],['Nascimento',reportDate(m.data_nascimento)],['Telefone',m.whatsapp_phone||m.telefone],['E-mail',m.email],['Endereço',m.endereco],['CPF',m.cpf]].map(([a,b])=>[String(a),reportText(b)||'Não informado'])}];
  const related=obligations.filter(o=>obligationMember(o)===m.id).sort((a,b)=>String(a.data).localeCompare(String(b.data)));
  if(options.includeEvolution){model.sections.push({title:'Evolução espiritual — dados registrados pela casa',headers:['Campo','Registro'],widths:[1,3],rows:[['Orixá de frente',m.orixa_frente],['Adjunto',m.adjunto],['Feitura',reportDate(m.data_feitura)],['Quizilas',Array.isArray(m.quizilas)?m.quizilas.join(', '):m.quizilas]].map(([a,b])=>[String(a),reportText(b)||'Não informado'])});model.sections.push({title:'Linha do tempo de obrigações',headers:['Data','Obrigação','Situação'],widths:[1,2,1],rows:related.map(o=>[reportDate(o.data),reportText(o.titulo),obligationStatus(o)])});}
  if(options.includeObligations)model.sections.push({title:'Obrigações e orientações',headers:['Data / hora','Obrigação / situação','Orientações'],widths:[1.2,1.8,3],rows:related.map(o=>[`${reportDate(o.data)} ${reportText(o.hora).slice(0,5)}`,`${reportText(o.titulo)}\n${obligationStatus(o)}${o.pdf_storage_path?'\nDocumento anexado no sistema.':''}`,obligationDescription(o)])});
  if(options.includeNotes)model.sections.push({title:'Anotações sigilosas — uso reservado ao titular',headers:['Título','Data registrada','Anotação'],widths:[1,1,3],rows:reportNotes(m.notas_sigilosas)});
 }else{
  const ob=obligations.find(r=>r.id===request.id);if(!ob)throw new ReportError(404,'Obrigação não encontrada nesta casa.');const memberId=obligationMember(ob),m=members.find(r=>r.id===memberId);if(memberId&&!m)throw new ReportError(409,'O membro vinculado não foi encontrado nesta casa. Revise a obrigação.');model.title='Ficha de obrigação';model.subtitle=reportText(ob.titulo);
  model.sections=[{title:'Identificação e programação',headers:['Campo','Registro'],widths:[1,3],rows:[['Membro',m?reportText(m.nome):'Sem membro vinculado'],['Obrigação',reportText(ob.titulo)],['Data e horário',`${reportDate(ob.data)} ${reportText(ob.hora).slice(0,5)}`],['Situação',obligationStatus(ob)],['Orientações',obligationDescription(ob)||'Não informado'],['Anexo',ob.pdf_storage_path?'Documento disponível no sistema.':'Sem documento anexado.']]},
   {title:'Conferência no papel — não altera a situação no sistema',headers:['Conferência','Registro manual'],widths:[1,3],rows:[['Responsável','________________________________________'],['Conferido em','____ / ____ / ________'],['Observações','\n\n\n\n'],['Assinatura','________________________________________']]}];
 }
 return model;
}
export async function reportRows(sb:SupabaseClient,table:string,tenant:string,columns='*'):Promise<ReportRow[]>{
 const rows:ReportRow[]=[],ids=new Set<string>();let after='';
 for(let page=0;page<200;page++){let q=sb.from(table).select(columns);q=table==='calendario_axe'?q.eq('tenant_id',tenant):q.or(`tenant_id.eq.${tenant},lider_id.eq.${tenant}`);q=q.order('id',{ascending:true}).limit(500);if(after)q=q.gt('id',after);const{data,error}=await q;if(error)throw error;if(!Array.isArray(data))throw new ReportError(503,'Não foi possível consultar os registros completos.');
  for(const row of data as ReportRow[]){if(!row.id||ids.has(row.id))throw new ReportError(409,'Os registros mudaram durante a consulta. Gere o documento novamente.');if(row.tenant_id&&row.tenant_id!==tenant)throw new ReportError(409,'Um vínculo de casa precisa ser revisado antes da impressão.');ids.add(row.id);rows.push(row);}
  if(data.length<500)return rows;after=String((data as unknown as ReportRow[])[data.length-1].id);
 }throw new ReportError(413,'O relatório excedeu o limite de consulta. Reduza os filtros ou o período.');
}
export async function reportFinanceRevision(sb:SupabaseClient,tenant:string){const{data,error}=await sb.from('financeiro_revisoes').select('revisao').eq('tenant_id',tenant).maybeSingle();if(error)throw new ReportError(503,'O controle do financeiro está indisponível. Tente novamente.');return String(data?.revisao??0);}
