import type {SupabaseClient} from '@supabase/supabase-js';
import {memberPhoneIdentity} from '../../lib/memberPhone.js';
import {isMetaCloudDirectConfigured,sendMetaCloudText} from './metaCloudSend.js';

export const MEMBER_REGISTRATION_WINBACK_BUTTON='Ativar 15 dias grátis';
export const MEMBER_REGISTRATION_WINBACK_PAYLOAD='axc_autocadastro_15d_v1';
type Inbound={from:string;body:string;messageType?:string;externalId?:string;raw?:Record<string,unknown>};
const label=(value:unknown)=>String(value||'').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
function payload(message:Inbound):string{
 const raw=message.raw||{};const button=raw.button as {payload?:unknown}|undefined;
 const interactive=raw.interactive as {button_reply?:{id?:unknown}}|undefined;
 return String(button?.payload||interactive?.button_reply?.id||'').trim();
}
export function isMemberRegistrationWinback(message:Inbound):boolean{
 return label(message.body)===label(MEMBER_REGISTRATION_WINBACK_BUTTON)||payload(message).startsWith('axc_autocadastro_15d_');
}
/** Preserve DDD; accept the historical eight-digit mobile form without matching other owners by suffix. */
export function winbackPhoneIdentity(raw:unknown):string|null{
 let phone=String(raw||'').replace(/\D/g,'');
 if(phone.startsWith('55')&&[12,13].includes(phone.length))phone=phone.slice(2);
 if(/^[1-9]{2}[6-9]\d{7}$/.test(phone))phone=phone.slice(0,2)+'9'+phone.slice(2);
 return memberPhoneIdentity(phone);
}
export async function resolveMemberRegistrationWinbackOwner(sb:SupabaseClient,phone:string){
 const identity=winbackPhoneIdentity(phone);if(!identity)return null;
 const matches:any[]=[];
 for(let from=0;from<10000;from+=500){
  const {data,error}=await sb.from('perfil_lider').select('id,nome_terreiro,whatsapp,deleted_at,is_admin_global,tenant_id')
   .is('deleted_at',null).order('id').range(from,from+499);
  if(error)throw Error('Não foi possível validar o titular da casa.');
  for(const house of data||[])if(house.whatsapp&&winbackPhoneIdentity(house.whatsapp)===identity&&
   !house.is_admin_global&&(!house.tenant_id||house.tenant_id===house.id)&&house.nome_terreiro&&house.nome_terreiro!=='Meu Terreiro')matches.push(house);
  if((data||[]).length<500)return matches.length===1?{tenantId:String(matches[0].id),phone:identity}:null;
 }
 throw Error('Não foi possível concluir a identificação do titular.');
}
type Reply=(phone:string,text:string,tenantId:string)=>Promise<unknown>;
const reply:Reply=async(phone,text,tenantId)=>{
 if(!isMetaCloudDirectConfigured())throw Error('Confirmação WhatsApp indisponível.');
 return sendMetaCloudText(phone,text,{tenantId,source:'member_registration_winback_confirmation',
  idempotencyKey:'member-registration-winback-15d-confirmation:'+tenantId,metadata:{campaign:'member_registration_winback_15d_v1'}});
};
export async function activateMemberRegistrationWinback(sb:SupabaseClient,message:Inbound,send:Reply=reply){
 if(!isMemberRegistrationWinback(message))return{handled:false,applied:false};
 // Plain text and foreign/altered button payloads cannot activate this campaign.
 const value=payload(message);
 if(!['button','interactive'].includes(message.messageType||'')||!message.externalId||
   (value&&value!==MEMBER_REGISTRATION_WINBACK_PAYLOAD&&label(value)!==label(MEMBER_REGISTRATION_WINBACK_BUTTON)))return{handled:true,applied:false};
 const owner=await resolveMemberRegistrationWinbackOwner(sb,message.from);
 if(!owner)return{handled:true,applied:false};
 const {data,error}=await sb.rpc('member_registration_winback_activate',{
  p_tenant_id:owner.tenantId,p_phone:owner.phone,p_message_id:message.externalId,
 });
 if(error)throw Error('Não foi possível ativar os 15 dias. Nenhuma confirmação de ativação foi enviada.');
 if(!data?.applied)return{handled:true,applied:false,reason:data?.reason,expiresAt:data?.expiresAt};
 let confirmationSent=false;
 try{
  await send(owner.phone,'Axé! 🌿\n\nSeus 15 dias gratuitos no AxéCloud foram ativados. Seu acesso está liberado e os dados da sua casa foram mantidos.\n\nEntre no painel: https://axecloud.com.br/entrar\n\nPara usar o autocadastro, abra Filhos de Santo > Convidar médiuns e compartilhe o link com a corrente.',owner.tenantId);
  confirmationSent=true;
 }catch{console.warn('[WINBACK] 15 dias ativados; confirmação de WhatsApp pendente.');}
 return{handled:true,applied:true,expiresAt:data.expiresAt,confirmationSent,tenantId:owner.tenantId};
}
