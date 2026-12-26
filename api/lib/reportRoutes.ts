import type{Express,Request}from'express';
import type{SupabaseClient,User}from'@supabase/supabase-js';
import{REPORT_KINDS,parseReportRequest,ReportError,type ReportCapabilities,type ReportKind,type ReportRequest}from'../../lib/reports.js';
import{requireAuthOrRespond}from'./requireAuth.js';
import{readActiveDelegation}from'./delegatedAccess.js';
import{hasPlanAccess,isLifetimePlan}from'../../src/constants/plans.js';
import{isSubscriptionAccessActive}from'./subscriptionAccess.js';
import{buildReportModel,reportRows,reportFinanceRevision,type ReportRow}from'./reportData.js';
import{renderReportPdf}from'./reportPdf.js';
import {parsePurchasePdfRequest,purchasePdfGroups,renderPurchasePdf} from './preparationPurchasePdf.js';
import {canPrepare} from '../../design-systems/menu-local-20261029/preparationModel.js';
import type{LogEventInput}from'./auditLog.js';
import{createRateLimit}from'./rateLimit.js';
type Deps={supabaseAdmin:SupabaseClient;enabled?:()=>boolean;verify?: (req:Request)=>Promise<User|null>;audit?:(event:LogEventInput)=>Promise<void>};
const disabled:ReportCapabilities={enabled:false,members:false,giras:false,finance:false,notes:false};
const reportLimit=createRateLimit({windowMs:60000,max:12,keyPrefix:'pdf-reports',message:{error:'Aguarde um minuto antes de gerar outros documentos.'}});
export async function reportAccess(sb:SupabaseClient,user:User,tenant:string){
 const{data:house,error}=await sb.from('perfil_lider').select('*').eq('id',tenant).maybeSingle();if(error)throw error;
 if(!house||house.is_blocked||house.deleted_at)throw new ReportError(403,'O acesso a esta casa não está disponível.');
 const owner=user.id===tenant,grant=owner?null:await readActiveDelegation(sb,user.id,tenant);
 if(!owner&&!grant)throw new ReportError(403,'Você não tem acesso aos relatórios desta casa.');
 const{data:sub,error:subError}=await sb.from('subscriptions').select('status,expires_at,plan').eq('id',tenant).maybeSingle();if(subError)throw subError;
 if(!isLifetimePlan(sub?.plan||house.plan)&&!isSubscriptionAccessActive(sub))throw new ReportError(403,'A assinatura da casa precisa estar ativa para gerar documentos.');
 const allows=(key:string)=>owner||['visualizar','gerenciar'].includes(String(grant?.permissoes?.[key]||''));
 const capabilities:ReportCapabilities={enabled:true,members:allows('members')&&hasPlanAccess(sub?.plan||house.plan,'children'),giras:allows('giras')&&hasPlanAccess(sub?.plan||house.plan,'calendar'),finance:allows('finance')&&hasPlanAccess(sub?.plan||house.plan,'financial_reports'),notes:owner&&hasPlanAccess(sub?.plan||house.plan,'notes')};
 return {house,capabilities};
}
export function assertReportPermission(kind:ReportKind,input:ReportRequest,c:ReportCapabilities){
 const base=kind==='financeiro'?c.finance:kind==='ficha-obrigacao'?c.giras:c.members;
 if(!base||((input.filters?.memberFilter==='debt'||input.filters?.sort==='attention')&&!c.finance)||((input.options?.includeEvolution||input.options?.includeObligations)&&!c.giras)||input.options?.includeNotes&&!c.notes)throw new ReportError(403,'Você não tem autorização para as seções selecionadas.');
}
export async function recordReportAudit(sb:SupabaseClient,event:LogEventInput){
 const {error}=await sb.from('access_logs').insert({event_type:'report.generated',user_id:event.userId,target_type:event.targetType,target_id:event.targetId,tenant_id:event.tenantId,metadata:event.metadata});
 if(error)throw new ReportError(503,'Não foi possível registrar a emissão do documento. Tente novamente.','REPORT_AUDIT_UNAVAILABLE');
}
export function reportsEnabled(env:Record<string,string|undefined>=process.env){return (env.REPORTS_ENABLED??env.REPORTS_PILOT_ENABLED)==='true';}
export function registerReportRoutes(app:Express,{supabaseAdmin:sb,enabled=reportsEnabled,verify,audit=event=>recordReportAudit(sb,event)}:Deps){
 const authenticate=async(req:Request,res:any)=>verify?await verify(req):requireAuthOrRespond(sb,req,res);
 const failure=(res:any,error:unknown)=>{const known=error instanceof ReportError;res.status(known?error.status:500).json({error:known?error.message:'Não foi possível gerar o documento. Tente novamente.',code:known?error.code:'REPORT_FAILED'});};
 app.post('/api/v1/preparo/pedido-pdf',reportLimit,async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, must-revalidate');res.setHeader('X-Content-Type-Options','nosniff');
  try{
   const user=await authenticate(req,res);if(!user){if(!res.headersSent)res.status(401).json({error:'Entre na sua conta.'});return;}
   const input=parsePurchasePdfRequest(req.body),tenant=input.tenantId;
   if(!canPrepare({userId:user.id,tenantId:tenant,profile:{}}))throw new ReportError(403,'Este recurso não está liberado para esta casa.');
   if(!enabled())throw new ReportError(403,'A geração de relatórios está temporariamente desabilitada.');
   const authorize=async()=>{
    const access=await reportAccess(sb,user,tenant);
    if(!access.capabilities.giras||!canPrepare({userId:user.id,tenantId:tenant,profile:access.house})||!['admin','zelador','lider','leader'].includes(String(access.house.role||'').toLowerCase()))throw new ReportError(403,'Você não tem autorização para este pedido.');
    return access.house;
   };
   const house=await authorize();
   const read=async()=>{const{data,error}=await sb.from('piloto_pedido_compras').select('conteudo,versao').eq('tenant_id',tenant).eq('registro_id',tenant).maybeSingle();if(error)throw error;return data;};
   const row=await read();if(!row)throw new ReportError(404,'Salve o pedido antes de gerar o PDF.');
   if(row.versao!==input.version)throw new ReportError(409,'O pedido mudou. Reabra o relatório para gerar a versão atual.');
   const pdf=await renderPurchasePdf(house,purchasePdfGroups(row.conteudo,input.category));
   if((await read())?.versao!==input.version)throw new ReportError(409,'O pedido mudou durante a geração. Reabra o relatório.');
   await authorize();if(!enabled())throw new ReportError(403,'A geração de documentos foi desabilitada.');
   await audit({eventType:'report.generated',userId:user.id,tenantId:tenant,targetType:'pedido-compras',targetId:tenant,metadata:{type:'pedido-compras',category:input.category,reserved:false},req});
   res.type('application/pdf').setHeader('Content-Disposition','attachment; filename="axecloud-pedido-compras.pdf"');res.send(pdf);
  }catch(error){failure(res,error);}
 });
 app.get('/api/v1/relatorios/capabilities',async(req,res)=>{res.setHeader('Cache-Control','private, no-store');try{const user=await authenticate(req,res);if(!user){if(!res.headersSent)res.status(401).json({error:'Entre na sua conta.'});return;}if(!enabled())return res.json(disabled);const tenant=parseReportRequest({tenantId:String(req.query.tenantId||'')},'filhos').tenantId;return res.json((await reportAccess(sb,user,tenant)).capabilities);}catch(error){failure(res,error);}});
 app.post('/api/v1/relatorios/:tipo',reportLimit,async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store, must-revalidate');res.setHeader('X-Content-Type-Options','nosniff');
  try{
   const user=await authenticate(req,res);if(!user){if(!res.headersSent)res.status(401).json({error:'Entre na sua conta.'});return;}
   if(!REPORT_KINDS.includes(req.params.tipo as ReportKind))throw new ReportError(400,'Tipo de relatório inválido.');
   const kind=req.params.tipo as ReportKind,input=parseReportRequest(req.body,kind),tenant=input.tenantId;
   if(!enabled())throw new ReportError(403,'A geração de relatórios está temporariamente desabilitada.');
   const{house,capabilities}=await reportAccess(sb,user,tenant);assertReportPermission(kind,input,capabilities);
   const needsFinance=kind==='financeiro'||(input.filters?.memberFilter==='debt'||input.filters?.sort==='attention'),needsMembers=kind!=='financeiro',needsObligations=kind==='ficha-obrigacao'||!!(input.options?.includeEvolution||input.options?.includeObligations);
   const revision=needsFinance?await reportFinanceRevision(sb,tenant):'';
   const [members,obligations,finance]=await Promise.all([
    needsMembers?reportRows(sb,'filhos_de_santo',tenant,kind==='ficha-obrigacao'?'id,nome,tenant_id,lider_id':'*'):Promise.resolve([] as ReportRow[]),
    needsObligations?reportRows(sb,'calendario_axe',tenant):Promise.resolve([] as ReportRow[]),
    needsFinance?reportRows(sb,'financeiro',tenant):Promise.resolve([] as ReportRow[]),
   ]);
   // Do not pass confidential notes to the renderer unless explicitly authorized.
   if(!input.options?.includeNotes)for(const member of members)delete member.notas_sigilosas;
   const {data:directory,error:directoryError}=await sb.from('terreiros_diretorio').select('nome,endereco,bairro,cidade,estado,telefone').eq('claimed_by_tenant_id',house.id).order('verified_at',{ascending:false,nullsFirst:false}).order('updated_at',{ascending:false}).limit(1).maybeSingle();
   if(directoryError)throw new ReportError(503,'Não foi possível consultar os dados da casa. Tente novamente.');
   const model=buildReportModel(kind,input,house,members,obligations.filter(o=>o.tipo==='Obrigação'),finance,directory||{});
   const pdf=await renderReportPdf(model);
   if(needsFinance&&revision!==await reportFinanceRevision(sb,tenant))throw new ReportError(409,'O financeiro mudou durante a geração. Gere o documento novamente.','FINANCE_SNAPSHOT_CHANGED');
   if(!enabled())throw new ReportError(403,'A geração de documentos foi desabilitada.');assertReportPermission(kind,input,(await reportAccess(sb,user,tenant)).capabilities);
   await audit({eventType:'report.generated',userId:user.id,tenantId:tenant,targetType:kind,targetId:input.id||tenant,metadata:{type:kind,filters:input.filters,options:input.options,reserved:model.reserved},req});
   res.type('application/pdf').setHeader('Content-Disposition',`inline; filename="axecloud-${kind}.pdf"`);res.send(pdf);
  }catch(error){failure(res,error);}
 });
}
