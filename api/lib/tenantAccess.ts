import type { SupabaseClient } from "@supabase/supabase-js";
import { isConsoleGlobalAdmin } from "./consoleAdmin.js";
import { resolveFilhoRowIdForFinance } from "./resolveFilhoRowIdForFinance.js";
import { digitsOnlyCpf, isValidFilhoCpfCadastro } from "../../lib/brCpf.js";
import { normalizeBrWhatsAppNational } from "../../src/lib/whatsappPhone.js";
import { readActiveDelegation } from './delegatedAccess.js';
import { grantAllows } from '../../lib/delegatedPolicy.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type FilhoHouseRefs = {
  id?: string | null;
  user_id?: string | null;
  lider_id?: string | null;
  tenant_id?: string | null;
};

export function normalizeQueryTenantId(raw: unknown): string {
  if (raw == null) return "";
  const s = String(Array.isArray(raw) ? raw[0] : raw).trim();
  if (!s || s === "undefined" || s === "null" || s === "NaN") return "";
  return s;
}

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(String(value || "").trim());
}

/** Resolve perfil_lider.id a partir do id do zelador ou do tenant_id. */
export async function resolveLeaderId(
  supabaseAdmin: SupabaseClient,
  idOrTenantId: string
): Promise<string> {
  const id = String(idOrTenantId || "").trim();
  if (!id || !isValidUuid(id)) return id;
  const { data } = await supabaseAdmin
    .from("perfil_lider")
    .select("id")
    .or(`id.eq.${id},tenant_id.eq.${id}`)
    .maybeSingle();
  return data?.id || id;
}

/** Filho shadow (f_*@axecloud.internal) ou vínculo em filhos_de_santo. */
export function isShadowFilhoAuthEmail(email?: string | null): boolean {
  const e = String(email || "").toLowerCase().trim();
  return (
    (e.startsWith("f_") && e.endsWith("@axecloud.internal")) ||
    (e.startsWith("filho_") && e.endsWith("@axecloud.com"))
  );
}

const SHADOW_EMAIL_F = /^f_([0-9a-f-]{36})@axecloud\.internal$/i;
const SHADOW_EMAIL_FILHO = /^filho_([0-9a-f-]+)@axecloud\.com$/i;

async function filhoHouseRefsById(
  supabaseAdmin: SupabaseClient,
  filhoId: string
): Promise<FilhoHouseRefs | null> {
  const id = String(filhoId || "").trim();
  if (!id) return null;
  const { data: exact } = await supabaseAdmin
    .from("filhos_de_santo")
    .select("id, user_id, lider_id, tenant_id")
    .eq("id", id)
    .maybeSingle();
  if (exact) return exact;
  if (id.length >= 8 && id.length < 36) {
    const { data: rows } = await supabaseAdmin
      .from("filhos_de_santo")
      .select("id, user_id, lider_id, tenant_id")
      .ilike("id", `${id}%`)
      .limit(2);
    if (rows?.length === 1) return rows[0] as FilhoHouseRefs;
  }
  return null;
}

async function loadFilhoHouseRefs(
  supabaseAdmin: SupabaseClient,
  user: { id: string; email?: string | null },
  requestedTenantId?: string
): Promise<FilhoHouseRefs | null> {
  const target = normalizeQueryTenantId(requestedTenantId);
  const canonical = target ? await resolveLeaderId(supabaseAdmin,target) : "";
  const scoped = (query: any) => target ? query.or([target,canonical].flatMap(id=>[`tenant_id.eq.${id}`,`lider_id.eq.${id}`]).join(",")) : query;
  const { data: child } = await scoped(supabaseAdmin
    .from("filhos_de_santo")
    .select("id, user_id, lider_id, tenant_id")
    .eq("user_id", user.id))
    .maybeSingle();
  if (child) return child;

  const email = String(user.email || "").trim().toLowerCase();
  const shadowF = email.match(SHADOW_EMAIL_F);
  if (shadowF?.[1]) {
    const byShadow = await filhoHouseRefsById(supabaseAdmin, shadowF[1]);
    if (byShadow && byShadow.user_id===user.id && (!target || await filhoCanAccessTenant(supabaseAdmin,byShadow,target))) return byShadow;
  }
  const shadowFilho = email.match(SHADOW_EMAIL_FILHO);
  if (shadowFilho?.[1]) {
    const byShadow = await filhoHouseRefsById(supabaseAdmin, shadowFilho[1]);
    if (byShadow && byShadow.user_id===user.id && (!target || await filhoCanAccessTenant(supabaseAdmin,byShadow,target))) return byShadow;
  }

  if (email && !SHADOW_EMAIL_F.test(email) && !SHADOW_EMAIL_FILHO.test(email)) {
    const { data: byEmail } = await scoped(supabaseAdmin
      .from("filhos_de_santo")
      .select("id, user_id, lider_id, tenant_id")
      .eq("email", email))
      .maybeSingle();
    if (byEmail && byEmail.user_id===user.id) {
      if (byEmail.lider_id === user.id) return null;
      return byEmail;
    }
  }

  return null;
}

/** Resolve vínculo do filho (user_id, e-mail real ou sombra) com fallback ao Auth Admin. */
export async function resolveFilhoHouseRefs(
  supabaseAdmin: SupabaseClient,
  user: { id: string; email?: string | null },
  requestedTenantId?: string
): Promise<FilhoHouseRefs | null> {
  let refs = await loadFilhoHouseRefs(supabaseAdmin, user, requestedTenantId);
  if (refs || user.email) return refs;
  try {
    const { data } = await supabaseAdmin.auth.admin.getUserById(user.id);
    const email = data?.user?.email;
    if (!email) return null;
    return loadFilhoHouseRefs(supabaseAdmin, { id: user.id, email }, requestedTenantId);
  } catch {
    return null;
  }
}

async function filhoCanAccessTenant(
  supabaseAdmin: SupabaseClient,
  child: { lider_id?: string | null; tenant_id?: string | null },
  tid: string
): Promise<boolean> {
  const houseRefs = new Set<string>();
  for (const raw of [child.lider_id, child.tenant_id]) {
    if (!raw) continue;
    const s = String(raw).trim();
    if (!s) continue;
    houseRefs.add(s);
    houseRefs.add(await resolveLeaderId(supabaseAdmin, s));
  }
  const requestedLeader = await resolveLeaderId(supabaseAdmin, tid);
  return houseRefs.has(tid) || houseRefs.has(requestedLeader);
}

export async function resolveTenantAccessForUser(
  supabaseAdmin: SupabaseClient,
  userId: string,
  userEmail?: string | null
): Promise<{ tenantId: string; isGlobalAdmin: boolean; role: "admin" | "filho" }> {
  const { data: profile } = await supabaseAdmin
    .from("perfil_lider")
    .select("id, tenant_id, is_admin_global, nome_terreiro")
    .eq("id", userId)
    .maybeSingle();

  const trustedGlobalAdmin = await isConsoleGlobalAdmin(supabaseAdmin, { id: userId, email: userEmail });

  if (profile && (profile.is_admin_global || (profile.nome_terreiro && profile.nome_terreiro !== "Meu Terreiro"))) {
    const profileTenant = String(profile?.tenant_id || profile?.id || "").trim();
    return {
      tenantId: profileTenant,
      isGlobalAdmin: trustedGlobalAdmin,
      role: "admin",
    };
  }

  const child = await resolveFilhoHouseRefs(supabaseAdmin, { id: userId, email: userEmail });
  if (child) {
    const childTenant = String(child.tenant_id || child.lider_id || "").trim();
    return { tenantId: childTenant, isGlobalAdmin: false, role: "filho" };
  }

  const profileTenant = String(profile?.tenant_id || profile?.id || "").trim();
  if (profileTenant) {
    return {
      tenantId: profileTenant,
      isGlobalAdmin: trustedGlobalAdmin,
      role: "admin",
    };
  }

  return { tenantId: "", isGlobalAdmin: false, role: "filho" };
}

export async function assertZeladorTenantAccess(
  supabaseAdmin: SupabaseClient,
  userId: string,
  tenantId: string
): Promise<boolean> {
  if (await readActiveDelegation(supabaseAdmin,userId,tenantId)) return true;
  const { data: prof } = await supabaseAdmin
    .from("perfil_lider")
    .select("id, tenant_id, nome_terreiro")
    .eq("id", userId)
    .maybeSingle();

  if (prof && prof.nome_terreiro && prof.nome_terreiro !== "Meu Terreiro") {
    const a = await resolveLeaderId(supabaseAdmin, tenantId);
    const b = await resolveLeaderId(supabaseAdmin, String(prof.tenant_id || prof.id));
    if (a === b) return true;
  }

  if (await resolveFilhoHouseRefs(supabaseAdmin, { id: userId })) return false;
  if (!prof) return false;
  const a = await resolveLeaderId(supabaseAdmin, tenantId);
  const b = await resolveLeaderId(supabaseAdmin, String(prof.tenant_id || prof.id));
  return a === b;
}

/** Zelador do tenant ou admin global (filhos retornam false). */
export async function assertZeladorOrGlobalAdmin(
  supabaseAdmin: SupabaseClient,
  user: { id: string; email?: string | null },
  tenantId: string
): Promise<boolean> {
  if (await isConsoleGlobalAdmin(supabaseAdmin, user)) return true;
  return assertZeladorTenantAccess(supabaseAdmin, user.id, tenantId);
}

/** Retorna o registro filhos_de_santo do usuário autenticado, se for filho. */
export async function resolveAuthenticatedFilho(
  supabaseAdmin: SupabaseClient,
  userId: string
): Promise<{ id: string; user_id?: string | null; tenant_id?: string | null; lider_id?: string | null } | null> {
  const filho = await resolveFilhoHouseRefs(supabaseAdmin, { id: userId });
  if (!filho?.id) return null;
  return { ...filho, id: String(filho.id) };
}

export async function assertUserCanAccessTenant(
  supabaseAdmin: SupabaseClient,
  user: { id: string; email?: string | null },
  tenantId: string
): Promise<boolean> {
  const tid = normalizeQueryTenantId(tenantId);
  if (!tid || !isValidUuid(tid)) return false;

  if (await isConsoleGlobalAdmin(supabaseAdmin, user)) return true;

  const { data: profile } = await supabaseAdmin
    .from("perfil_lider")
    .select("id, tenant_id, is_admin_global, nome_terreiro")
    .eq("id", user.id)
    .maybeSingle();

  if (profile && (profile.is_admin_global || (profile.nome_terreiro && profile.nome_terreiro !== "Meu Terreiro"))) {
    const leaderId = await resolveLeaderId(supabaseAdmin, tid);
    const profTenant = await resolveLeaderId(supabaseAdmin, String(profile.tenant_id || profile.id));
    if (leaderId === profTenant) return true;
  }

  // Filho tem prioridade — shadow users podem ter perfil_lider fantasma ("Meu Terreiro").
  const child = await resolveFilhoHouseRefs(supabaseAdmin, user,tid===user.id?undefined:tid);
  if (child) {
    // Cache legado do login às vezes grava o auth user id do filho como tenantId.
    if (tid === String(user.id || "").trim()) {
      const houseId = String(child.lider_id || child.tenant_id || "").trim();
      if (houseId) return filhoCanAccessTenant(supabaseAdmin, child, houseId);
    }
    return filhoCanAccessTenant(supabaseAdmin, child, tid);
  }

  // A scoped miss must not revive a stale leader profile for a member.
  const { data: anyMember, error: memberError } = await supabaseAdmin
    .from("filhos_de_santo").select("id").eq("user_id", user.id).limit(1).maybeSingle();
  if (memberError) throw memberError;
  if (anyMember || await resolveFilhoHouseRefs(supabaseAdmin, user)) return false;

  if (profile) {
    const requested = await resolveLeaderId(supabaseAdmin, tid);
    const owned = await resolveLeaderId(supabaseAdmin, String(profile.tenant_id || profile.id));
    return requested === owned;
  }

  return false;
}

/** Corrige tenantId da query quando filho envia o próprio auth user id por cache legado. */
export async function normalizeFilhoRequestTenantId(
  supabaseAdmin: SupabaseClient,
  user: { id: string; email?: string | null },
  tenantId: string
): Promise<string> {
  const tid = normalizeQueryTenantId(tenantId);
  if (!tid) return "";
  if (tid !== String(user.id || "").trim()) return tid;
  const child = await resolveFilhoHouseRefs(supabaseAdmin, user);
  if (!child) return tid;
  return String(child.lider_id || child.tenant_id || "").trim() || tid;
}

/**
 * Resolve tenant efetivo para rotas financeiras/children.
 * Nunca confia cegamente em tenantId da query — valida posse via JWT user.
 */
export async function resolveFinanceiroTenantScope(
  supabaseAdmin: SupabaseClient,
  authenticatedUserId: string,
  userRole: string | undefined,
  tenantFromQuery: string
): Promise<string> {
  const q = normalizeQueryTenantId(tenantFromQuery);
  const role = String(userRole || "").toLowerCase();

  let ownTenant = "";

  const child = await resolveFilhoHouseRefs(supabaseAdmin, { id: authenticatedUserId });

  if (child || role === "filho") {
    const ref = String(child?.lider_id || child?.tenant_id || "").trim();
    if (ref) {
      const { data: leader } = await supabaseAdmin
        .from("perfil_lider")
        .select("tenant_id, id")
        .eq("id", ref)
        .maybeSingle();
      ownTenant =
        String(leader?.tenant_id || "").trim() ||
        String(leader?.id || "").trim() ||
        String(child?.tenant_id || "").trim();
    }
  } else {
    const { data: profile } = await supabaseAdmin
      .from("perfil_lider")
      .select("tenant_id, id")
      .eq("id", authenticatedUserId)
      .maybeSingle();

    const fromProfile = String(profile?.tenant_id || "").trim();
    if (fromProfile) {
      ownTenant = fromProfile;
    } else if (profile?.id) {
      ownTenant = String(profile.id).trim();
    }
  }

  if (q) {
    const ok = await assertUserCanAccessTenant(supabaseAdmin, { id: authenticatedUserId }, q);
    return ok ? q : "";
  }

  return ownTenant;
}

/** Campos persistíveis em filhos_de_santo (POST/PUT /api/children). */
export const ALLOWED_CHILD_UPDATE_FIELDS = new Set([
  "nome",
  "email",
  "whatsapp_phone",
  "cpf",
  "data_nascimento",
  "data_entrada",
  "data_feitura",
  "orixa_frente",
  "cargo",
  "foto_url",
  "endereco",
  "adjunto",
  "status",
  "quizilas",
  "notas_sigilosas",
  "limite_lojinha",
  "bloquear_fiado_loja",
  "display_birthday",
  "receive_birthday_greetings",
  "mensalidade_isento",
]);

const CHILD_DATE_FIELDS = new Set(["data_nascimento", "data_entrada", "data_feitura"]);

/** Normaliza payload do prontuário (aliases da UI + tipos para Postgres). */
export function normalizeChildPayload(body: Record<string, unknown>): Record<string, unknown> {
  const raw: Record<string, unknown> = { ...(body || {}) };

  if (raw.contato != null && raw.whatsapp_phone == null) {
    raw.whatsapp_phone = raw.contato;
  }
  if (raw.orixa != null && raw.orixa_frente == null) {
    raw.orixa_frente = raw.orixa;
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!ALLOWED_CHILD_UPDATE_FIELDS.has(key)) continue;

    if (key === 'mensalidade_isento') {
      if (typeof value !== 'boolean') throw Object.assign(new Error('Selecione mensalidade ativa ou isento.'), {statusCode:400});
      out[key] = value; continue;
    }
    if (key === 'display_birthday' || key === 'receive_birthday_greetings') {
      if(typeof value !== 'boolean')throw Object.assign(new Error('Preferência de aniversário inválida.'),{statusCode:400});
      out[key]=value;continue;
    }
    if (CHILD_DATE_FIELDS.has(key)) {
      out[key] = value === "" || value == null ? null : value;
      continue;
    }

    if (key === "quizilas") {
      if (Array.isArray(value)) {
        out[key] = value.map((q) => String(q).trim()).filter(Boolean);
      } else if (typeof value === "string") {
        out[key] = value
          .split(",")
          .map((q) => q.trim())
          .filter(Boolean);
      } else if (value == null) {
        out[key] = null;
      }
      continue;
    }

    if (key === "email") {
      const emailStr = String(value || "").trim().toLowerCase();
      out[key] = emailStr || null;
      continue;
    }

    if (key === "whatsapp_phone" && typeof value === "string") {
      const digits = value.replace(/\D/g, "");
      if (!digits) {
        out[key] = null;
        continue;
      }
      try {
        out[key] = normalizeBrWhatsAppNational(value);
      } catch (err) {
        throw Object.assign(
          new Error(err instanceof Error ? err.message : "WhatsApp inválido."),
          { statusCode: 400 }
        );
      }
      continue;
    }

    if (key === "cpf" && value != null) {
      const cpf = digitsOnlyCpf(String(value));
      if (!cpf) {
        out[key] = null;
        continue;
      }
      // Aceita 6 dígitos (senha de acesso) ou CPF completo (11) — comprovante automático exige 11.
      if (!isValidFilhoCpfCadastro(cpf)) {
        throw Object.assign(
          new Error(
            cpf.length === 6
              ? "Informe 6 dígitos válidos para a senha de acesso (evite 000000, 123456…)."
              : cpf.length === 11
                ? "CPF inválido. Confira os 11 dígitos."
                : "Informe os 6 primeiros dígitos (senha) ou o CPF completo (11 dígitos, para comprovante)."
          ),
          { statusCode: 400 }
        );
      }
      out[key] = cpf;
      continue;
    }

    if (key === "limite_lojinha") {
      out[key] = Math.max(0, Number(value) || 0);
      continue;
    }

    if (key === "bloquear_fiado_loja") {
      out[key] = Boolean(value);
      continue;
    }

    out[key] = value;
  }

  return out;
}

/** @deprecated Use normalizeChildPayload */
export function pickAllowedChildFields(body: Record<string, unknown>): Record<string, unknown> {
  return normalizeChildPayload(body);
}

const OBRIGACAO_PDF_PATH_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/obrigacoes\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/.+/i;

/** Valida acesso de gestão por Giras ou leitura pessoal do próprio filho. */
export async function assertObrigacaoPdfStorageAccess(
  supabaseAdmin: SupabaseClient,
  user: { id: string; email?: string | null },
  tenantId: string,
  normalizedPath: string
): Promise<boolean> {
  const tid = normalizeQueryTenantId(tenantId);
  const path = String(normalizedPath || "").replace(/\\/g, "/");
  if (!tid || !path.startsWith(`${tid}/`) || !OBRIGACAO_PDF_PATH_RE.test(path)) {
    return false;
  }

  const childIdMatch = path.match(/\/obrigacoes\/([^/]+)\//i);
  const pathChildId = childIdMatch?.[1];
  if (!pathChildId || !isValidUuid(pathChildId)) return false;

  const delegation=await readActiveDelegation(supabaseAdmin,user.id,tid);
  if(delegation&&grantAllows(delegation.permissoes,'giras','visualizar'))return true;
  if(!delegation&&await assertZeladorTenantAccess(supabaseAdmin,user.id,tid))return true;

  const {data:linkedChild,error:linkedChildError}=await supabaseAdmin.from('filhos_de_santo').select('user_id,tenant_id,lider_id,status').eq('id',pathChildId).maybeSingle();
  if(linkedChildError)throw linkedChildError;
  if(!linkedChild||!['ativo','active'].includes(String(linkedChild.status||'').trim().toLowerCase()))return false;
  if(linkedChild.user_id) {
    if(linkedChild.user_id!==user.id)return false;
  } else {
    const legacyId=await resolveFilhoRowIdForFinance(supabaseAdmin,{jwtUserId:user.id,jwtEmail:user.email});
    if(legacyId!==pathChildId)return false;
  }
  return filhoCanAccessTenant(supabaseAdmin, linkedChild, tid);
}
