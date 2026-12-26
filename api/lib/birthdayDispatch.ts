import type {SupabaseClient} from '@supabase/supabase-js';
import webpush from 'web-push';
import {createHash} from 'node:crypto';
import {birthdayClock,isActiveBirthdayMember,observedBirthday} from '../../lib/birthdayCalendar.js';
import {loadActiveTenantScopeIds} from './activeTenantScope.js';
import {birthdayHouse,loadBirthdayRows} from './birthdayRoutes.js';
import {tenantDispatchEnabled} from './tenantDispatchPolicy.js';
import {configureWhatsAppDeliveryTracking} from './whatsappDeliveryTracking.js';
import {logAndSendWhatsApp} from './whatsappSendCore.js';
import {normalizeBrWhatsAppMsisdn} from '../../src/lib/whatsappPhone.js';
import {ensureOfficialWhatsAppReady} from '../../src/services/evolution.service.js';

type Event={tenant_id:string;occurrence_date:string;recipient_key:string;recipient_user_id?:string;subject_id?:string;channel:'in_app'|'push'|'whatsapp';event_kind:'birthday'|'birthday_summary';payload?:Record<string,unknown>};
type Claim=Event&{id:string;claim_token:string;attempts:number};
type Outcome={status:'sent'|'failed'|'unknown'|'skipped';providerId?:string;error?:string};
export function birthdayFailure(error:any):Outcome {
  const status=Number(error?.httpStatus||error?.statusCode);
  return {status:error?.code==='WA_SEND_IN_PROGRESS'?'unknown':status>=400&&status<500?'failed':'unknown',error:String(error?.message||'Envio sem confirmação. Confira o provedor antes de repetir.').slice(0,500)};
}
export async function reconcileBirthdayWhatsApp(db:SupabaseClient,day:string){
  const pending=await db.from('birthday_deliveries').select('id,tenant_id,attempts').eq('occurrence_date',day).eq('channel','whatsapp').eq('status','unknown');
  if(pending.error)throw pending.error;
  for(const row of pending.data||[]){
    const tracked=await db.from('whatsapp_deliveries').select('external_id,status').eq('idempotency_key',`tenant:${row.tenant_id}:birthday:${row.id}:${row.attempts}`).maybeSingle();
    if(tracked.error)throw tracked.error;
    if(tracked.data?.external_id&&['accepted','sent','delivered','read'].includes(tracked.data.status)){
      const result=await db.from('birthday_deliveries').update({status:'sent',provider_id:tracked.data.external_id,error:null,updated_at:new Date().toISOString()}).eq('id',row.id).eq('status','unknown');
      if(result.error)throw result.error;
    }
  }
}
export async function deliverBirthdayEvent(db:SupabaseClient,event:Event,send:(claim:Claim)=>Promise<Outcome>,allowed:()=>Promise<boolean>){
  if(!await allowed())return 'skipped';
  const {data,error}=await db.rpc('claim_birthday_delivery',{p_event:event});if(error)throw error;
  const claim=data?.[0] as Claim|undefined;if(!claim)return 'deduped';
  let result:Outcome,sending=false;
  try{
    if(!await allowed())result={status:'skipped',error:'Preferências ou vínculo alterados.'};
    else{sending=true;result=await send(claim);}
  }catch(error){result=sending?birthdayFailure(error):{status:'failed',error:'Não foi possível conferir as preferências antes do envio.'};}
  const saved=await db.rpc('finish_birthday_delivery',{p_id:claim.id,p_token:claim.claim_token,p_status:result.status,p_provider_id:result.providerId||null,p_error:result.error||null});
  if(saved.error||saved.data!==true)throw saved.error||Error('A confirmação do envio não foi gravada.');
  return result.status;
}
function phone(value:unknown){try{return normalizeBrWhatsAppMsisdn(String(value||''));}catch{return '';}}
async function sendBirthdayWhatsApp(db:SupabaseClient,input:Parameters<typeof logAndSendWhatsApp>[1]):Promise<Outcome>{
  // Checking channel readiness cannot send a message, so failures here are safe to retry.
  try{await ensureOfficialWhatsAppReady();}catch{return {status:'failed',error:'Canal oficial do WhatsApp indisponível. Uma nova tentativa será feita hoje.'};}
  const out=await logAndSendWhatsApp(db,input);
  return out.messageId?{status:'sent',providerId:out.messageId}:{status:'unknown',error:'Provedor não retornou confirmação.'};
}
export async function runBirthdayJobs(db:SupabaseClient,now=new Date()){
  const clock=birthdayClock(now),counts={sent:0,failed:0,unknown:0,skipped:0,deduped:0,errors:0};
  if(clock.hour<9||clock.hour>=20)return counts;
  configureWhatsAppDeliveryTracking(db);
  await reconcileBirthdayWhatsApp(db,clock.day);
  const active=await loadActiveTenantScopeIds(db);
  const {data:profiles,error}=await db.from('perfil_lider').select('id,tenant_id,nome_terreiro,whatsapp,whatsapp_publico').is('deleted_at',null);
  if(error)throw error;
  const processed=new Set<string>();
  const record=async(event:Event,send:(claim:Claim)=>Promise<Outcome>,allowed:()=>Promise<boolean>)=>{
    try{const status=await deliverBirthdayEvent(db,event,send,allowed);counts[status]++;}catch{counts.errors++;}
  };
  for(const profile of profiles||[]){
    if(!active.has(profile.id)&&!active.has(profile.tenant_id))continue;
    try{
      const house=await birthdayHouse(db,profile.tenant_id||profile.id);if(processed.has(house.leaderId))continue;processed.add(house.leaderId);
      // Preferences can be stored against a legacy leader id; both records must permit sending.
      const houseAllowed=async()=>birthdayClock().day===clock.day&&birthdayClock().hour>=9&&birthdayClock().hour<20&&(await Promise.all(house.refs.map(id=>tenantDispatchEnabled(db,id,'aniversario')))).every(Boolean);
      if(!await houseAllowed())continue;
      const rows=await loadBirthdayRows(db,house.refs),due=rows.filter(row=>isActiveBirthdayMember(row)&&String(row.data_nascimento).slice(0,10)<=clock.day&&observedBirthday(row.data_nascimento,+clock.day.slice(0,4))===clock.day);
      for(const child of due){
        if(child.receive_birthday_greetings===false)continue;
        const base={tenant_id:house.tenantId,occurrence_date:clock.day,subject_id:String(child.id),event_kind:'birthday' as const};
        const allowed=async()=>{
          if(!await houseAllowed())return false;
          const {data,error}=await db.from('filhos_de_santo').select('id,user_id,status,data_nascimento,tenant_id,lider_id,receive_birthday_greetings').eq('id',child.id).maybeSingle();
          if(error)throw error;
          return Boolean(data&&isActiveBirthdayMember(data)&&data.receive_birthday_greetings!==false&&data.user_id===child.user_id&&house.refs.includes(String(data.tenant_id||data.lider_id))&&observedBirthday(data.data_nascimento,+clock.day.slice(0,4))===clock.day);
        };
        const title='Feliz aniversário!',body=`${house.name} deseja a você um novo ciclo de alegria, saúde e muito axé!`;
        if(child.user_id){
          await record({...base,recipient_key:'user:'+child.user_id,recipient_user_id:child.user_id,channel:'in_app'},async()=>({status:'sent'}),allowed);
          const subscriptions=await db.from('push_subscriptions').select('id,subscription_object').eq('user_id',child.user_id);
          if(subscriptions.error)counts.errors++;
          for(const sub of subscriptions.data||[]){
            const endpoint=String(sub.subscription_object?.endpoint||'');if(!endpoint)continue;
            const key=createHash('sha256').update(endpoint).digest('hex').slice(0,32);
            await record({...base,recipient_key:`user:${child.user_id}:${key}`,recipient_user_id:child.user_id,channel:'push'},async()=>{
              const pub=process.env.VAPID_PUBLIC_KEY||process.env.VITE_VAPID_PUBLIC_KEY,priv=process.env.VAPID_PRIVATE_KEY;
              if(!pub||!priv)return {status:'failed',error:'Avisos no dispositivo indisponíveis.'};
              webpush.setVapidDetails('mailto:contato@axecloud.com.br',pub,priv);
              try{
                await webpush.sendNotification(sub.subscription_object,JSON.stringify({title,body,url:'/dashboard?space=member#home',tag:`birthday:${house.tenantId}:${clock.day}:${child.id}`}),{TTL:Math.max(1,Math.floor((Date.parse(clock.day+'T20:00:00-03:00')-Date.now())/1000)),timeout:20000});
                return {status:'sent',providerId:key};
              }catch(error:any){if([404,410].includes(error?.statusCode)){await db.from('push_subscriptions').delete().eq('id',sub.id).eq('user_id',child.user_id);return {status:'skipped',error:'Inscrição expirada.'};}throw error;}
            },allowed);
          }
        }
        await record({...base,recipient_key:'child:'+child.id,recipient_user_id:child.user_id||undefined,channel:'whatsapp'},async claim=>{
          const contact=await db.from('filhos_de_santo').select('whatsapp_phone').eq('id',child.id).maybeSingle();
          if(contact.error)return {status:'failed',error:'Não foi possível consultar o WhatsApp do membro.'};const target=phone(contact.data?.whatsapp_phone);
          if(!target)return {status:'skipped',error:'Membro sem WhatsApp válido.'};
          return sendBirthdayWhatsApp(db,{tenantId:house.tenantId,filhoId:child.id,tipo:'aniversario',phone:target,message:`Feliz aniversário, ${child.nome}! ${body}`,nomeMembro:child.nome,nomeTerreiro:house.name,idTerreiro:house.tenantId,variables:{__dispatchKey:`birthday:${claim.id}:${claim.attempts}`}});
        },allowed);
      }
      const visible=due.filter(child=>child.display_birthday!==false);
      if(visible.length){
        const base={tenant_id:house.tenantId,occurrence_date:clock.day,recipient_key:'user:'+house.leaderId,recipient_user_id:house.leaderId,event_kind:'birthday_summary' as const};
        const summaryAllowed=async()=>await houseAllowed()&&(await loadBirthdayRows(db,house.refs)).some(child=>isActiveBirthdayMember(child)&&child.display_birthday!==false&&observedBirthday(child.data_nascimento,+clock.day.slice(0,4))===clock.day);
        await record({...base,channel:'in_app'},async()=>({status:'sent'}),summaryAllowed);
        await record({...base,channel:'whatsapp'},async claim=>{
          const auth=await db.auth.admin.getUserById(house.leaderId);if(auth.error)return {status:'failed',error:'Não foi possível consultar o contato da zeladoria.'};
          const target=phone(auth.data.user?.user_metadata?.whatsapp||profile.whatsapp||profile.whatsapp_publico);
          if(!target)return {status:'skipped',error:'Zeladoria sem WhatsApp válido.'};
          let current:Record<string,any>[];
          try{current=(await loadBirthdayRows(db,house.refs)).filter(child=>isActiveBirthdayMember(child)&&child.display_birthday!==false&&observedBirthday(child.data_nascimento,+clock.day.slice(0,4))===clock.day);}
          catch{return {status:'failed',error:'Não foi possível conferir a visibilidade dos aniversariantes.'};}
          if(!current.length)return {status:'skipped'};
          const names=current.map(child=>child.nome).join(', '),summary=names.length>650?`${current.length} membros. Consulte os nomes no painel da casa`:names;
          return sendBirthdayWhatsApp(db,{tenantId:house.tenantId,tipo:'aniversario_resumo',phone:target,message:`Aniversariantes de hoje no ${house.name}: ${summary}. Celebre com a corrente!`,nomeMembro:'Zelador(a)',nomeTerreiro:house.name,idTerreiro:house.tenantId,variables:{aniversariantes:summary,__dispatchKey:`birthday:${claim.id}:${claim.attempts}`}});
        },summaryAllowed);
      }
    }catch{counts.errors++;}
  }
  return counts;
}
