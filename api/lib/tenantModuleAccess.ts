import type {RequestHandler} from 'express';
import type {SupabaseClient, User} from '@supabase/supabase-js';
import {verifyUser} from './verifyUser.js';
import {secureCompare} from './secureCompare.js';

export type ModuleAccessState = 'active'|'member'|'subscription_expired'|'blocked'|'deleted'|'revoked';
const states = new Set<ModuleAccessState>(['active','member','subscription_expired','blocked','deleted','revoked']);

export async function readModuleAccess(sb: SupabaseClient, userId: string): Promise<ModuleAccessState> {
  const {data,error}=await sb.rpc('platform_module_access_state',{p_user_id:userId});
  if(error||!states.has(data))throw Error('Não foi possível verificar o acesso à casa. Tente novamente.');
  return data;
}

/** These routes still authenticate and authorize their own account operations. */
export function moduleAccessControlPath(path: string): boolean {
  return /^\/api\/(?:v1\/)?(?:public|auth|webhooks?)(?:\/|$)/.test(path)
    || /^\/api\/v1\/checkout\/efi(?:\/|$)/.test(path)
    || ['/api/tenant-info','/api/v1/account/module-access','/api/v1/onboarding/status',
      '/api/v1/account/permanent-delete','/api/v1/legal/accept-terms','/api/v1/telemetry/failure',
      '/api/pilot/signout','/api/health','/api/health-check','/api/public-config'].includes(path);
}

export function moduleAccessError(state: ModuleAccessState,userId: string) {
  const code=state==='subscription_expired'?'SUBSCRIPTION_REQUIRED':state==='deleted'?'TENANT_DELETED':state==='revoked'?'AUTH_SESSION_REVOKED':'TENANT_BLOCKED';
  return {code,userId,state,error:state==='subscription_expired'?'Sua assinatura venceu. Renove para acessar os módulos.':'O acesso a esta casa está suspenso.'};
}

type Verify=(sb:SupabaseClient,token:string)=>Promise<{user:User|null;error:unknown}>;
export function tenantModuleAccessMiddleware(sb:SupabaseClient,verify:Verify=verifyUser):RequestHandler {
  return async(req,res,next)=>{
    // The night worker authenticates CRON_SECRET in its own endpoint.
    if(req.path==='/api/cron'&&req.method==='GET'&&req.query.job==='night-outbound')return next();
    // Service jobs have a dedicated secret; never validate it as a manager JWT.
    const cronToken=String(req.headers.authorization||'').match(/^Bearer\s+(\S+)$/i)?.[1]||'';
    if(req.path==='/api/cron'&&req.method==='GET'&&process.env.CRON_SECRET&&secureCompare(cronToken,process.env.CRON_SECRET))return next();
    if(!req.path.startsWith('/api/')||moduleAccessControlPath(req.path))return next();
    const token=String(req.headers.authorization||'').match(/^Bearer\s+(\S+)$/i)?.[1];
    if(!token)return next(); // Public requests retain each route's existing authentication.
    try{
      const result=await verify(sb,token);
      if(result.error||!result.user)return res.status(401).json({error:'Sessão inválida.'});
      const state=await readModuleAccess(sb,result.user.id);
      if(state==='active'||state==='member')return next();
      res.setHeader('Cache-Control','private, no-store');
      res.setHeader('Set-Cookie',['__Host-axecloud-pilot','__Host-axecloud-member-pilot'].map(name=>`${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`));
      return res.status(state==='revoked'?401:403).json(moduleAccessError(state,result.user.id));
    }catch{return res.status(503).json({code:'MODULE_ACCESS_UNAVAILABLE',error:'Não foi possível verificar o acesso à casa. Tente novamente.'});}
  };
}

export function moduleAccessHandler(sb:SupabaseClient,verify:Verify=verifyUser):RequestHandler {
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    const token=String(req.headers.authorization||'').match(/^Bearer\s+(\S+)$/i)?.[1];
    if(!token)return res.status(401).json({error:'Entre na sua conta.'});
    try{
      const result=await verify(sb,token);
      if(result.error||!result.user)return res.status(401).json({error:'Sessão inválida.'});
      const state=await readModuleAccess(sb,result.user.id);
      return res.json({userId:result.user.id,state,allowed:state==='active'||state==='member'});
    }catch{return res.status(503).json({error:'Não foi possível verificar o acesso à casa. Tente novamente.'});}
  };
}
