import type {Express} from 'express';
import {createClient,type SupabaseClient,type User,type Session} from '@supabase/supabase-js';
import {createRateLimit} from './rateLimit.js';
import {getSupabaseServerUrl,getSupabaseServerAnonKey} from './supabaseServerEnv.js';
import {hashMemberPassword,validMemberPassword} from './memberAccessPassword.js';
import {isMemberIdentity} from './memberSessionAccess.js';
import {createAuditLog} from './createAuditLog.js';
import {logEvent} from './auditLog.js';

const invalidLink=()=>Object.assign(Error('Este link expirou ou já foi utilizado. Solicite um novo acesso à zeladoria.'),{statusCode:401});
const unavailable=()=>Object.assign(Error('Não foi possível concluir este acesso. Solicite um novo link à zeladoria.'),{statusCode:409});
type Verification={user:User;session:Session;discard:()=>Promise<void>};
type VerifyLink=(token:string)=>Promise<Verification>;
async function verifyLink(token:string):Promise<Verification>{
 const url=getSupabaseServerUrl(),key=getSupabaseServerAnonKey();
 if(!url||!key)throw unavailable();
 const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 const {data,error}=await client.auth.verifyOtp({token_hash:token,type:'magiclink'});
 if(error||!data.user||!data.session)throw invalidLink();
 return {user:data.user,session:data.session,discard:async()=>{await client.auth.signOut({scope:'local'});}};
}

/** No browser session is issued until the password is committed for the verified member. */
export async function completeMemberAccessLink(sb:SupabaseClient,body:any,verify:VerifyLink=verifyLink){
 const {token,newPassword,confirmPassword}=body||{};
 if(typeof token!=='string'||!/^(?:[a-f0-9]{56}|[a-f0-9]{64})$/i.test(token))throw invalidLink();
 if(!validMemberPassword(newPassword))throw Object.assign(Error('Use de 8 a 128 caracteres, sem espaços, com maiúscula, minúscula, número e símbolo.'),{statusCode:400});
 if(newPassword!==confirmPassword)throw Object.assign(Error('A confirmação da nova senha não confere.'),{statusCode:400});
 const verified=await verify(token);
 try{
  if(!isMemberIdentity(verified.user)||!verified.session.access_token||!verified.session.refresh_token)throw unavailable();
  const {data,error}=await sb.rpc('member_access_link_set_password',{
   p_user_id:verified.user.id,p_password_hash:await hashMemberPassword(newPassword),
  });
  if(error||!data?.memberId||!data?.tenantId)throw unavailable();
  return {member:data,userId:verified.user.id,session:{access_token:verified.session.access_token,
   refresh_token:verified.session.refresh_token,expires_in:verified.session.expires_in,token_type:'bearer'}};
 }catch(error){await verified.discard().catch(()=>undefined);throw error;}
}

const limiter=createRateLimit({windowMs:15*60*1000,max:12,keyPrefix:'member-access-link-password',
 message:{error:'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.'}});
export function registerMemberAccessLinkRoutes(app:Express,sb:SupabaseClient,verify:VerifyLink=verifyLink){
 app.post('/api/v1/filho/access-link/complete',limiter,async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  try{
   const result=await completeMemberAccessLink(sb,req.body,verify);
   void createAuditLog(sb,req,'auth.login_success','success',result.member.tenantId,{surface:'app',mode:'filho',
    filhoId:result.member.memberId,nome:result.member.name,userId:result.userId,
    loginMethod:'access_link_password',source:'member-access-link'});
   void logEvent(sb,{eventType:'filho.password.set_via_link',userId:result.userId,targetType:'filho',
    targetId:result.member.memberId,tenantId:result.member.tenantId,
    description:'Membro definiu sua senha pelo link de acesso.',req});
   return res.json({success:true,session:result.session,userId:result.userId});
  }catch(error){const code=Number((error as any)?.statusCode);const status=[400,401,409].includes(code)?code:500;
   return res.status(status).json({error:status===500?'Não foi possível concluir o acesso. Solicite um novo link à zeladoria.':(error as Error).message});
  }
 });
}
