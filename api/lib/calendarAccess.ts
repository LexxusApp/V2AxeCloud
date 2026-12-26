import type { SupabaseClient } from "@supabase/supabase-js";
import { assertZeladorOrGlobalAdmin,resolveLeaderId } from "./tenantAccess.js";
import {resolveDelegatedModuleTenant,readActiveDelegation} from './delegatedAccess.js';
import {grantAllows} from '../../lib/delegatedPolicy.js';
import {isSubscriptionAccessActive} from './subscriptionAccess.js';
import {isConsoleGlobalAdmin} from './consoleAdmin.js';

export async function calendarManagementContext(sb:SupabaseClient,user:{id:string;email?:string|null},requestedTenantId?:string|null){
 const requestedTenant=String(requestedTenantId||'').trim();
 const resolvedRequestedTenant=requestedTenant?await resolveLeaderId(sb,requestedTenant):undefined;
 let managementTenant:string;
 try{managementTenant=await resolveDelegatedModuleTenant(sb,user.id,'giras','gerenciar',resolvedRequestedTenant);}
 catch(error:any){if(error?.code==='42501')return {error:'Acesso negado',status:403} as const;throw error;}
 const {data:profile,error}=await sb.from('perfil_lider').select('id,tenant_id,is_blocked,deleted_at').eq('id',user.id).maybeSingle();
 if(error)throw error;
 if(profile?.is_blocked||profile?.deleted_at)return {error:'Acesso suspenso',status:403} as const;
 const tenantId=managementTenant!==user.id?managementTenant:String(resolvedRequestedTenant||profile?.tenant_id||user.id);
 const isGlobalAdmin=await isConsoleGlobalAdmin(sb,user);
 if(!isGlobalAdmin&&!await assertZeladorOrGlobalAdmin(sb,user,tenantId))return {error:'Acesso negado',status:403} as const;
 const owner=await resolveLeaderId(sb,tenantId);
 const {data:subscription,error:subError}=await sb.from('subscriptions').select('plan,status,expires_at').eq('id',owner).maybeSingle();
 if(subError)throw subError;
 if(!isGlobalAdmin&&!isSubscriptionAccessActive(subscription))return {error:'Assinatura inativa',status:403} as const;
 return {tenantId,isGlobalAdmin};
}

/**
 * Intervalo de lembrete WhatsApp por gira (1–7 dias).
 * null / vazio / 0 / false = desligado.
 */
export function parseWaReminderIntervalDays(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "" || raw === false) return null;
  if (raw === true) return 2;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n > 7) return 7;
  return n;
}

/** Valida posse do evento (tenant/lider) antes de mutações destrutivas. */
export async function userCanModifyCalendarEvent(
  supabaseAdmin: SupabaseClient,
  user: { id: string; email?: string | null },
  eventId: string,
  requestedTenantId?: string | null
): Promise<{ allowed: boolean; notFound: boolean; tenantId?:string; scopeIds?:string[] }> {
  const id = String(eventId || "").trim();
  if (!id) return { allowed: false, notFound: true };

  const { data: event, error } = await supabaseAdmin
    .from("calendario_axe")
    .select("id, tenant_id, lider_id")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!event) return { allowed: false, notFound: true };

  const scopeIds = new Set<string>();
  for (const raw of [event.tenant_id,event.lider_id]) {
    const s = String(raw || "").trim();
    if (s) scopeIds.add(s);
  }
  if(!scopeIds.size)return {allowed:false,notFound:false};
  const canonicalIds=new Set(await Promise.all([...scopeIds].map(id=>resolveLeaderId(supabaseAdmin,id))));
  if(canonicalIds.size!==1)return {allowed:false,notFound:false};
  const canonicalTenant=[...canonicalIds][0];
  if(requestedTenantId && await resolveLeaderId(supabaseAdmin,requestedTenantId)!==canonicalTenant)return {allowed:false,notFound:false};
  const mutationScopeIds=[...new Set([...scopeIds,...canonicalIds])];

  if (await assertZeladorOrGlobalAdmin(supabaseAdmin, user, canonicalTenant)) {
    const delegation=await readActiveDelegation(supabaseAdmin,user.id,canonicalTenant);
    if(delegation&&!grantAllows(delegation.permissoes,'giras','gerenciar'))return {allowed:false,notFound:false};
    return {allowed:true,notFound:false,tenantId:canonicalTenant,scopeIds:mutationScopeIds};
  }
  return { allowed: false, notFound: false };
}

export function calendarEventTenantFilter(scopeIds:string[]):string{
 return [...new Set(scopeIds.map(id=>String(id||'').trim()).filter(Boolean))]
  .flatMap(id=>[`tenant_id.eq.${id}`,`lider_id.eq.${id}`]).join(',');
}

export async function resolveObligationNotice(
  sb: SupabaseClient,
  user: { id: string; email?: string | null },
  eventId: string,
  requestedTenant?: string,
) {
  const access = await userCanModifyCalendarEvent(sb, user, eventId, requestedTenant);
  if (!access.allowed || !access.tenantId || !access.scopeIds?.length) return null;
  const context = await calendarManagementContext(sb, user, access.tenantId);
  if ('error' in context) return null;
  const { data, error } = await sb.from('calendario_axe')
    .select('titulo, data, descricao')
    .eq('id', eventId)
    .eq('tipo', 'Obrigação')
    .or(calendarEventTenantFilter(access.scopeIds))
    .maybeSingle();
  if (error) throw error;
  const childId = String(data?.descricao || '').match(/(?:^|\n)=== METADADOS ===\r?\nFILHO_ID:([0-9a-f-]{36})\s*$/i)?.[1];
  if (!data || !childId) return null;
  return {
    childId,
    house: access.tenantId,
    title: 'Novo compromisso da casa',
    body: `${data.titulo} · ${data.data}`,
    url: '/dashboard#obrigacoes',
  };
}
