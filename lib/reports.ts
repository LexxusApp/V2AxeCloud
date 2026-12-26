export const REPORT_KINDS=['filhos','financeiro','ficha-filho','ficha-obrigacao'] as const;
export type ReportKind=typeof REPORT_KINDS[number];
export type ReportRequest={tenantId:string;id?:string;filters?:{query?:string;memberFilter?:string;sort?:string;start?:string;end?:string};options?:{includePhone?:boolean;includeEmail?:boolean;includeEvolution?:boolean;includeObligations?:boolean;includeNotes?:boolean}};
export type ReportCapabilities={enabled:boolean;members:boolean;giras:boolean;finance:boolean;notes:boolean};
export const REPORT_TITLES:Record<ReportKind,string>={filhos:'Relação de filhos',financeiro:'Relatório financeiro','ficha-filho':'Ficha individual','ficha-obrigacao':'Ficha de obrigação'};
export class ReportError extends Error{constructor(public status:number,message:string,public code='REPORT_ERROR'){super(message);}}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export function validReportDate(v:unknown):v is string{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+'T12:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;}
export function parseReportRequest(raw:unknown,kind:ReportKind):ReportRequest{
 if(!object(raw)||Object.keys(raw).some(k=>!['tenantId','id','filters','options'].includes(k))||typeof raw.tenantId!=='string'||!uuid.test(raw.tenantId))throw new ReportError(400,'Solicitação de relatório inválida.');
 if(raw.filters!==undefined&&!object(raw.filters)||raw.options!==undefined&&!object(raw.options))throw new ReportError(400,'Opções de relatório inválidas.');
 const f=(raw.filters||{}) as Record<string,unknown>,o=(raw.options||{}) as Record<string,unknown>;
 if(Object.keys(f).some(k=>!['query','memberFilter','sort','start','end'].includes(k))||Object.keys(o).some(k=>!['includePhone','includeEmail','includeEvolution','includeObligations','includeNotes'].includes(k))||Object.values(o).some(v=>typeof v!=='boolean'))throw new ReportError(400,'Opções de relatório inválidas.');
 if(f.query!==undefined&&(typeof f.query!=='string'||f.query.length>200)||f.memberFilter!==undefined&&!['all','active','inactive','status-pending','debt','app','data','birthday'].includes(String(f.memberFilter))||f.sort!==undefined&&!['name','recent','attention'].includes(String(f.sort)))throw new ReportError(400,'Filtros de membros inválidos.');
 if(raw.id!==undefined&&(typeof raw.id!=='string'||!uuid.test(raw.id)))throw new ReportError(400,'Identificador de registro inválido.');
 if((f.start!==undefined&&!validReportDate(f.start))||(f.end!==undefined&&!validReportDate(f.end)))throw new ReportError(400,'Período inválido.');
 if(kind.startsWith('ficha-')&&(typeof raw.id!=='string'||!uuid.test(raw.id)))throw new ReportError(400,'Selecione um registro válido.');
 if(kind==='financeiro'&&(!validReportDate(f.start)||!validReportDate(f.end)||f.start>f.end))throw new ReportError(400,'Confira o início e o fim do período.');
 if(kind!=='ficha-filho'&&(o.includeNotes||o.includeEvolution||o.includeObligations))throw new ReportError(400,'Essas seções pertencem à ficha individual.');
 return {tenantId:raw.tenantId.toLowerCase(),...(raw.id?{id:String(raw.id).toLowerCase()}:{}),filters:f as ReportRequest['filters'],options:o as ReportRequest['options']};
}
