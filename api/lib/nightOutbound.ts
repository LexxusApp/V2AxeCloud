import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash,randomUUID} from 'node:crypto';
import type {SupabaseClient} from '@supabase/supabase-js';
import {essentialNightMessage,nightModeState} from '../../lib/nightMode.js';

export type NightKind='meta_template'|'meta_text'|'evolution_template'|'evolution_text'|'sms'|'receipt_controls'|'receipt_media'|'push';
export type NightJob={id:string;kind:NightKind;recipient:string;tenant_id:string|null;source:string;payload:any;tracking:any;attempt_id:string};
export type DeferredDelivery={queued:true;nightQueueId:string;scheduledAt:string;messageId?:string;deliveryId?:string;recipientWaId?:string};
type Operation={id:string;actor?:string;queued:number;scheduledAt?:string;replayId?:string;essential?:boolean};
const operations=new AsyncLocalStorage<Operation>();
let database:SupabaseClient|undefined;
export function configureNightOutbound(sb:SupabaseClient){database=sb;}
export function nightDatabase(){return database;}
export function setNightActor(actor:string){const context=operations.getStore();if(context)context.actor=actor;}
export function runNightReplay<T>(id:string,work:()=>Promise<T>){return operations.run({id:randomUUID(),queued:0,replayId:id},work);}
export function withNightIntent<T>(source:string,template:string|undefined,work:()=>Promise<T>){return operations.run({...operations.getStore()||{id:randomUUID(),queued:0},essential:essentialNightMessage(source,template)},work);}
function canonical(value:any):string{return JSON.stringify(value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,JSON.parse(canonical(value[key])??'null')])):Array.isArray(value)?value.map(item=>JSON.parse(canonical(item)??'null')):value);}
export async function deferNightOutbound(input:{kind:NightKind;recipient:string;payload:any;tracking?:any;source?:string;template?:string},sb=database):Promise<DeferredDelivery|null>{
  const state=nightModeState();
  const source=String(input.source||input.tracking?.source||input.tracking?.metadata?.tipo||'notification').trim().toLowerCase();
  if(!state.active||operations.getStore()?.essential||essentialNightMessage(source,input.template))return null;
  if(!sb)throw Object.assign(Error('A fila do modo noturno está temporariamente indisponível. Nenhuma mensagem foi enviada.'),{code:'NIGHT_QUEUE_UNAVAILABLE',statusCode:503});
  const context=operations.getStore(),tracking=input.tracking||{},recipient=input.kind==='push'?input.recipient:input.recipient.replace(/\D/g,'');
  if(context?.replayId)return{queued:true,nightQueueId:context.replayId,scheduledAt:state.nextDispatchAt!};
  const eventId=tracking.metadata?.eventId;
  const identity=eventId&&source==='aviso_gira'?{eventId}:tracking.idempotencyKey?{key:tracking.idempotencyKey}:{kind:input.kind,payload:input.payload,source};
  const fingerprint=createHash('sha256').update(canonical({tenant:tracking.tenantId||null,recipient,at:state.nextDispatchAt,identity})).digest('hex');
  const result=await sb.rpc('enqueue_night_outbound',{p_fingerprint:fingerprint,p_kind:input.kind,p_recipient:recipient,p_tenant:tracking.tenantId||null,
    p_source:source,p_payload:input.payload,p_tracking:tracking,p_operation:context?.id||null,p_actor:context?.actor||tracking.requestedBy||null});
  if(result.error||!result.data?.id)throw Object.assign(Error('Não foi possível guardar a mensagem na fila noturna. Nenhum disparo foi realizado.'),{code:'NIGHT_QUEUE_UNAVAILABLE',statusCode:503});
  if(context){context.queued++;context.scheduledAt=result.data.availableAt;}
  return {queued:true,nightQueueId:result.data.id,scheduledAt:result.data.availableAt};
}
export function nightOperationMiddleware(req:any,res:any,next:()=>void){
  if(!String(req.path||req.url||'').startsWith('/api'))return next();
  const context:Operation={id:randomUUID(),queued:0};
  res.setHeader('X-Night-Operation',context.id);
  res.setHeader('X-Night-Active',nightModeState().active?'1':'0');
  const json=res.json.bind(res);
  res.json=(body:any)=>{
    if(context.queued&&res.statusCode<400&&body&&typeof body==='object'&&!Array.isArray(body))body={...body,nightMode:{queued:context.queued,scheduledAt:context.scheduledAt,operationId:context.id}};
    return json(body);
  };
  operations.run(context,next);
}
