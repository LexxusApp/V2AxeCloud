import type {SupabaseClient} from '@supabase/supabase-js';
import {memberPhoneIdentity,formatMemberPhone} from '../../lib/memberPhone.js';
import {MEMBER_SELF_REGISTRATION_NOTICE_TEMPLATE,memberSelfRegistrationNoticeComponents} from '../../lib/memberSelfRegistrationNotice.js';
import {isMetaCloudDirectConfigured,sendMetaCloudTemplate} from './metaCloudSend.js';

export const SELF_REGISTRATION_NOTICE='membro_autocadastro_zelador';

/** Informational only. Never changes the member's status or credentials. */
export async function notifyMemberSelfRegistrationWhatsApp(sb:SupabaseClient,tenantId:string,memberId:string) {
  if(!isMetaCloudDirectConfigured())return {sent:false,reason:'not-configured'};
  const [member,verification,house,owner]=await Promise.all([
    sb.from('filhos_de_santo').select('id,nome,whatsapp_phone,tenant_id,lider_id,status').eq('id',memberId).eq('tenant_id',tenantId).eq('lider_id',tenantId).maybeSingle(),
    sb.from('member_registration_verifications').select('member_id,phone').eq('member_id',memberId).maybeSingle(),
    sb.from('perfil_lider').select('nome_terreiro').eq('id',tenantId).maybeSingle(),
    // The registered private contact of the actual owner, never a delegated member.
    sb.rpc('receipt_whatsapp_owner',{p_owner:tenantId}),
  ]);
  if(member.error||verification.error||house.error||owner.error)throw Error('Não foi possível conferir o aviso de autocadastro.');
  if(!member.data||member.data.status!=='Ativo'||!verification.data||!house.data)return {sent:false,reason:'not-self-registration'};
  const phone=memberPhoneIdentity(member.data.whatsapp_phone);
  if(!phone||phone!==verification.data.phone)return {sent:false,reason:'unverified-member-phone'};
  if(owner.data?.actor!==tenantId||!/^55\d{10,11}$/.test(owner.data?.phone||''))return {sent:false,reason:'no-owner-phone'};
  const delivered=await sendMetaCloudTemplate(owner.data.phone,MEMBER_SELF_REGISTRATION_NOTICE_TEMPLATE.name,MEMBER_SELF_REGISTRATION_NOTICE_TEMPLATE.language,
    memberSelfRegistrationNoticeComponents(house.data.nome_terreiro,member.data.nome,formatMemberPhone('+'+phone)),{
      tenantId,source:SELF_REGISTRATION_NOTICE,sourceId:memberId,
      idempotencyKey:`member-self-registration-owner:${tenantId}:${memberId}`,
      metadata:{registrationMemberId:memberId},
    });
  return 'queued' in delivered?{sent:false,queued:true}:{sent:Boolean(delivered.messageId)};
}
