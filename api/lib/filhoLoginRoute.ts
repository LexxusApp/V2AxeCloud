import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import dotenv from "dotenv";
import { hasInternationalPrefix, memberPhoneIdentity } from '../../lib/memberPhone.js';

import { applyDiscreteRouteCors } from "./corsOrigins.js";
import {
  clearFilhoLoginFailures,
  filhoLoginIsLocked,
  recordFilhoLoginFailure,
} from "./filhoLoginGuard.js";
import { filhoLoginRateLimit } from "./rateLimit.js";
import {
  filhoLoginRateLimitKey,
  isValidFilhoLoginId,
  parseFilhoLoginId,
} from "../../lib/filhoMatricula.js";
import { safeErrorMessage } from "./safeError.js";
import { createAuditLog } from "./createAuditLog.js";
import { findMemberByAccessPassword, validMemberPassword } from './memberAccessPassword.js';

dotenv.config();

const viteEnv = (import.meta as any).env || {};

function getServerEnv(...keys: string[]) {
  for (const key of keys) {
    const value = process.env[key] || viteEnv[key];
    if (value) return value;
  }
  return undefined;
}

const SUPABASE_URL = getServerEnv(
  "INTERNAL_SUPABASE_URL",
  "SUPABASE_INTERNAL_URL",
  "SUPABASE_URL",
  "VITE_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_URL"
);
const SUPABASE_SERVICE_ROLE_KEY = getServerEnv(
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SERVICE_KEY"
);
const SUPABASE_ANON_KEY = getServerEnv(
  "VITE_SUPABASE_ANON_KEY",
  "SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY"
);

const supabaseAdmin: SupabaseClient | null =
  SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      })
    : null;

const FILHO_LOGIN_DENIED = "Identificação ou senha incorretas.";
const LEGACY_ID_PREFIX_LEN = 12;

function sendJson(res: any, status: number, body: Record<string, unknown>) {
  res.status(status).setHeader("Content-Type", "application/json");
  return res.end(JSON.stringify(body));
}

function generateFilhoPassword(): string {
  return `Axe-${randomBytes(12).toString("base64url")}`;
}

async function auditFilhoLoginSuccess(
  req: any,
  child: { id: string; nome?: string | null; user_id?: string | null },
  method: string = "matricula"
): Promise<void> {
  if (!supabaseAdmin) return;
  try {
    const { data } = await supabaseAdmin
      .from("filhos_de_santo")
      .select("tenant_id, lider_id")
      .eq("id", child.id)
      .maybeSingle();
    const terreiroId =
      String((data as { tenant_id?: string } | null)?.tenant_id || "").trim() ||
      String((data as { lider_id?: string } | null)?.lider_id || "").trim() ||
      null;
    void createAuditLog(supabaseAdmin, req, "auth.login_success", "success", terreiroId, {
      surface: "app",
      mode: "filho",
      filhoId: child.id,
      nome: child.nome || null,
      userId: child.user_id || null,
      loginMethod: method,
      source: "filho-login-api",
    });
  } catch (e) {
    console.warn("[AUTH] audit filho login:", e instanceof Error ? e.message : e);
  }
}

function matriculaEntryYear(dataEntrada: string | null | undefined): number | null {
  if (!dataEntrada) return null;
  const year = new Date(String(dataEntrada)).getFullYear();
  return Number.isFinite(year) ? year : null;
}

async function filterMatchesByMatriculaYear(
  sb: SupabaseClient,
  matches: Array<{ id: string }>,
  matriculaYear: number
): Promise<Array<{ id: string; cpf: string | null; user_id: string | null; nome: string | null }>> {
  if (!matches.length) return [];

  const { data: rows, error } = await sb
    .from("filhos_de_santo")
    .select("id, data_entrada")
    .in(
      "id",
      matches.map((m) => m.id)
    );
  if (error) throw error;

  const yearOk = new Set(
    (rows || [])
      .filter((row) => matriculaEntryYear(row.data_entrada) === matriculaYear)
      .map((row) => row.id)
  );
  return matches.filter((m) => yearOk.has(m.id)) as Array<{
    id: string;
    cpf: string | null;
    user_id: string | null;
    nome: string | null;
  }>;
}

async function findChildByIdPrefix(
  sb: SupabaseClient,
  childIdInput: string,
  cpfPrefix: string
): Promise<{ child: any | null; ambiguous: boolean }> {
  const parsed = parseFilhoLoginId(childIdInput);
  const cpfDigits = String(cpfPrefix || "").replace(/\D/g, "");
  if (!parsed) return { child: null, ambiguous: false };

  if (parsed.kind === "uuid") {
    const lookupId = parsed.uuidPrefix;
    const { data, error } = await sb
      .from("filhos_de_santo")
      .select("id, cpf, user_id, nome")
      .eq("id", lookupId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return { child: null, ambiguous: false };
    const cleanCpf = String(data.cpf || "").replace(/\D/g, "");
    if (!cleanCpf.startsWith(cpfDigits)) return { child: null, ambiguous: false };
    return { child: data, ambiguous: false };
  }

  const prefix = parsed.uuidPrefix.replace(/-/g, "");
  const minPrefixLen = parsed.kind === "prefix" ? LEGACY_ID_PREFIX_LEN : 4;
  if (prefix.length < minPrefixLen) return { child: null, ambiguous: false };

  const { data, error } = await sb.rpc("find_filhos_for_login", {
    p_id_prefix: prefix,
    p_cpf_prefix: cpfDigits,
  });
  if (error) throw error;

  let matches = data || [];
  if (parsed.kind === "matricula" && parsed.matriculaYear) {
    matches = await filterMatchesByMatriculaYear(sb, matches, parsed.matriculaYear);
  }

  if (matches.length === 1) return { child: matches[0], ambiguous: false };
  if (matches.length > 1) return { child: null, ambiguous: true };
  return { child: null, ambiguous: false };
}

async function findChildSmart(
  sb: SupabaseClient,
  identifierInput: string,
  cpfPrefix: string
): Promise<{ child: any | null; ambiguous: boolean; method: 'email' | 'phone' | 'matricula' }> {
  const raw = String(identifierInput || "").trim();
  const cpfDigits = String(cpfPrefix || "").replace(/\D/g, "");

  // 1. Busca por E-mail (se contiver @)
  if (raw.includes("@") && raw.length >= 5) {
    const cleanEmail = raw.toLowerCase().trim();
    const { data, error } = await sb
      .from("filhos_de_santo")
      .select("id, cpf, user_id, nome, email, tenant_id, lider_id")
      .ilike("email", cleanEmail);
    if (error) throw error;

    const matchingCpf = (data || []).filter((c) => {
      const cleanCpf = String(c.cpf || "").replace(/\D/g, "");
      return cleanCpf.startsWith(cpfDigits);
    });

    if (matchingCpf.length === 1) return { child: matchingCpf[0], ambiguous: false, method: 'email' };
    if (matchingCpf.length > 1) return { child: null, ambiguous: true, method: 'email' };
    return { child: null, ambiguous: false, method: 'email' };
  }

  // 2. Busca por WhatsApp / Telefone nacional
  let cleanDigits = raw.replace(/\D/g, "");
  if (cleanDigits.startsWith("55") && cleanDigits.length >= 12) {
    cleanDigits = cleanDigits.slice(2);
  }
  if (cleanDigits.startsWith("0") && cleanDigits.length >= 11) {
    cleanDigits = cleanDigits.replace(/^0+/, "");
  }

  if (cleanDigits.length >= 8 && cleanDigits.length <= 16 && !raw.toUpperCase().startsWith("AXC-")) {
    const last8 = cleanDigits.slice(-8);
    const mid4 = cleanDigits.slice(-8, -4);
    const last4 = cleanDigits.slice(-4);

    const orFilters = [
      `whatsapp_phone.ilike.%${last8}%`,
      `whatsapp_phone.ilike.%${mid4}-${last4}%`,
      `telefone.ilike.%${last8}%`,
      `telefone.ilike.%${mid4}-${last4}%`,
    ].join(",");

    let { data, error } = await sb
      .from("filhos_de_santo")
      .select("id, cpf, user_id, nome, whatsapp_phone, telefone, tenant_id, lider_id")
      .or(orFilters);
    // Older schemas have only whatsapp_phone; keep their existing CPF login working.
    if (error && /telefone/i.test(error.message || '') && (error.code === '42703' || error.code === 'PGRST204')) {
      const fallback = await sb.from('filhos_de_santo')
        .select('id, cpf, user_id, nome, whatsapp_phone, tenant_id, lider_id')
        .or(orFilters.split(',').filter(filter => filter.startsWith('whatsapp_phone.')).join(','));
      data = fallback.data as typeof data;
      error = fallback.error;
    }
    if (error) throw error;

    const matchingCpf = (data || []).filter((c) => {
      const cleanCpf = String(c.cpf || "").replace(/\D/g, "");
      return cleanCpf.startsWith(cpfDigits);
    });

    // Se houver mais de um que bate com os 8 dígitos finais + CPF, desambigua pelo número completo com DDD
    const internationalIdentity = memberPhoneIdentity(raw);
    const foreignPhone = hasInternationalPrefix(raw) && !internationalIdentity?.startsWith('55');
    const exactMatch = matchingCpf.filter((c) => {
      if (foreignPhone) return Boolean(internationalIdentity) && [c.whatsapp_phone, c.telefone]
        .some(phone => memberPhoneIdentity(phone) === internationalIdentity);
      const p1 = String(c.whatsapp_phone || "").replace(/\D/g, "").replace(/^0+/, "").replace(/^55(?=\d{10,11}$)/, "");
      const p2 = String(c.telefone || "").replace(/\D/g, "").replace(/^0+/, "").replace(/^55(?=\d{10,11}$)/, "");
      return p1 === cleanDigits || p2 === cleanDigits || p1.endsWith(cleanDigits) || p2.endsWith(cleanDigits);
    });

    const chosen = exactMatch.length === 1 ? exactMatch[0] : (!foreignPhone && matchingCpf.length === 1 ? matchingCpf[0] : null);

    if (chosen) return { child: chosen, ambiguous: false, method: 'phone' };
    if (matchingCpf.length > 1) return { child: null, ambiguous: true, method: 'phone' };
    return { child: null, ambiguous: false, method: 'phone' };
  }

  // 3. Fallback: Registro / Matrícula tradicional (AXC-ANO-XXXX ou UUID)
  const res = await findChildByIdPrefix(sb, raw, cpfDigits);
  return { ...res, method: 'matricula' };
}


function legacyFilhoEmails(child: { id: string }, childIdShort: string): string[] {
  const id = String(child.id || "");
  const short = String(childIdShort || id.substring(0, 4)).toLowerCase();
  return [
    `f_${id}@axecloud.internal`,
    `filho_${short}@axecloud.com`,
    `filho_${id}@axecloud.com`,
  ];
}

export async function resolveFilhoCredentials(sb: SupabaseClient, identifier: string, password: string) {
  if (/^\d{6}$/.test(password)) {
    const result = await findChildSmart(sb, identifier, password);
    if (result.child && await (await import('./memberSelfPassword.js')).isLegacyMemberLoginDisabled(sb, result.child.id))
      return { ...result, child: null };
    return result;
  }
  return { child: await findMemberByAccessPassword(sb, identifier, password), ambiguous: false, method: 'personal_password' };
}

async function findAuthUserByEmail(sb: SupabaseClient, email: string): Promise<any | null> {
  const target = email.toLowerCase();
  let page = 1;
  for (;;) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const found = (data?.users ?? []).find((u) => (u.email || "").toLowerCase() === target);
    if (found) return found;
    if (!data?.users?.length || data.users.length < 200) break;
    page += 1;
  }
  return null;
}

async function isZeladorAuthUser(sb: SupabaseClient, user: any): Promise<boolean> {
  if (!user?.id) return false;
  if (['admin','lider','leader','zelador'].includes(String(user.user_metadata?.role || '').toLowerCase())) return true;
  const {data: lider,error}=await sb.from('perfil_lider').select('id,role,nome_terreiro,is_admin_global').eq('id',user.id).maybeSingle();
  if(error) throw error;
  return Boolean(lider?.is_admin_global || (lider?.nome_terreiro && lider.nome_terreiro !== 'Meu Terreiro'));
}

export async function assertMemberAuthCandidate(sb: SupabaseClient, childId:string, user:any):Promise<void> {
  if(!user?.id || await isZeladorAuthUser(sb,user)) throw Error('Conta de acesso incompatível com o cadastro de membro.');
  const {data,error}=await sb.from('filhos_de_santo').select('id').eq('user_id',user.id);
  if(error) throw error;
  if((data||[]).some(row=>row.id!==childId)) throw Error('Conta vinculada a outro cadastro.');
}

/** Never replace an existing link or issue a session after an unconfirmed write. */
export async function confirmMemberAuthBinding(sb:SupabaseClient, child:{id:string;user_id?:string|null}, userId:string):Promise<void> {
  if(!child.id||!userId||(child.user_id && child.user_id!==userId)) throw Error('Vínculo do membro incompatível.');
  const query=child.user_id
    ? sb.from('filhos_de_santo').select('id,user_id').eq('id',child.id).eq('user_id',userId)
    : sb.from('filhos_de_santo').update({user_id:userId}).eq('id',child.id).is('user_id',null).select('id,user_id');
  const {data,error}=await query.maybeSingle();
  if(error)throw error;
  if(!data||data.id!==child.id||data.user_id!==userId)throw Error('Não foi possível confirmar o vínculo de acesso do membro.');
}

async function resolveFilhoAuthUser(
  sb: SupabaseClient,
  child: { id: string; user_id?: string | null; nome?: string | null },
  childIdShort: string
): Promise<any | null> {
  if(child.user_id){
    const {data,error}=await sb.auth.admin.getUserById(child.user_id);
    if(error)throw error;
    if(!data?.user || data.user.id!==child.user_id)throw Error('Conta vinculada indisponível.');
    await assertMemberAuthCandidate(sb,child.id,data.user);
    return data.user;
  }
  for(const email of legacyFilhoEmails(child,childIdShort)){
    const candidate=await findAuthUserByEmail(sb,email);
    if(!candidate)continue;
    await assertMemberAuthCandidate(sb,child.id,candidate);
    return candidate;
  }
  return null;
}

/** perfil_lider fantasma ("Meu Terreiro") quebra ACL de filho — remove no login. */
async function cleanupShadowFilhoPerfilLider(sb: SupabaseClient, userId: string): Promise<void> {
  if (!userId) return;
  try {
    const { data: userData } = await sb.auth.admin.getUserById(userId);
    if (userData?.user && (await isZeladorAuthUser(sb, userData.user))) {
      console.warn(`[AUTH] cleanupShadowFilhoPerfilLider abortado: usuário ${userId} é Zelador.`);
      return;
    }
    await sb
      .from("perfil_lider")
      .delete()
      .eq("id", userId)
      .eq("nome_terreiro", "Meu Terreiro");
  } catch {
    /* best-effort */
  }
}

async function issueFilhoSession(
  email: string,
  password: string
): Promise<{ access_token: string; refresh_token: string; expires_in: number; token_type: string }> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error("Supabase anon key não configurada no servidor.");
  }
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await authClient.auth.signInWithPassword({ email, password });
  if (error || !data.session) {
    throw error || new Error("Falha ao criar sessão do filho.");
  }
  return {
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    expires_in: data.session.expires_in ?? 3600,
    token_type: data.session.token_type ?? "bearer",
  };
}

export async function handleFilhoLoginRoute(req: any, res: any) {
  if (applyDiscreteRouteCors(req, res)) return;

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  await new Promise<void>((resolve, reject) => {
    filhoLoginRateLimit(req, res, (err?: unknown) => (err ? reject(err) : resolve()));
  }).catch(() => undefined);
  if (res.headersSent) return;

  if (!supabaseAdmin) {
    return sendJson(res, 503, { error: "Supabase não configurado na servidor." });
  }

  let childIdRaw = "";
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    let { childId, cpfPrefix, identifier, password } = body as { childId?: string; cpfPrefix?: string; identifier?: string; password?: string };

    const loginIdStr = String(identifier || childId || "").trim();
    childIdRaw = loginIdStr.toLowerCase().replace(/[^a-z0-9@._-]/g, "");
    // Old clients keep sending cpfPrefix. A six-digit password retains that login path.
    const suppliedPassword = typeof password === 'string' ? password : String(cpfPrefix || '').replace(/\D/g, '');
    const legacyCpfLogin = /^\d{6}$/.test(suppliedPassword);
    cpfPrefix = legacyCpfLogin ? suppliedPassword : '';

    if (!loginIdStr || (!legacyCpfLogin && !validMemberPassword(suppliedPassword))) {
      return sendJson(res, 400, {
        error: 'Informe seu E-mail, WhatsApp ou Registro e sua senha.',
      });
    }

    const isEmail = loginIdStr.includes("@");
    const digitsOnly = loginIdStr.replace(/\D/g, "");
    const isPhone = digitsOnly.length >= 10 && digitsOnly.length <= 13 && !loginIdStr.toUpperCase().startsWith("AXC-");

    if (!isEmail && !isPhone && !isValidFilhoLoginId(loginIdStr)) {
      return sendJson(res, 400, {
        error: "Informe seu E-mail, WhatsApp ou Registro (ex.: AXC-2021-B2CA).",
      });
    }

    if (filhoLoginIsLocked(childIdRaw, req)) {
      return sendJson(res, 429, {
        error: "Muitas tentativas incorretas para este usuário. Aguarde 30 minutos.",
      });
    }

    const { child, ambiguous, method } = await resolveFilhoCredentials(supabaseAdmin, loginIdStr, suppliedPassword);
    if (ambiguous) {
      recordFilhoLoginFailure(childIdRaw, req);
      return sendJson(res, 401, { error: FILHO_LOGIN_DENIED });
    }
    if (!child) {
      recordFilhoLoginFailure(childIdRaw, req);
      return sendJson(res, 401, { error: FILHO_LOGIN_DENIED });
    }

    if (legacyCpfLogin && !child.cpf) {
      return sendJson(res, 400, { error: "Identificação ou senha incorretas." });
    }

    const cleanCpf = String(child.cpf).replace(/\D/g, "");
    if (legacyCpfLogin && !cleanCpf.startsWith(cpfPrefix)) {
      recordFilhoLoginFailure(childIdRaw, req);
      return sendJson(res, 401, { error: FILHO_LOGIN_DENIED });
    }

    clearFilhoLoginFailures(childIdRaw, req);

    const fakeEmail = `f_${child.id}@axecloud.internal`;
    const generatedPassword = generateFilhoPassword();
    const authUser = await resolveFilhoAuthUser(supabaseAdmin, child, childIdRaw);

    if (authUser && !(await isZeladorAuthUser(supabaseAdmin, authUser))) {
      await confirmMemberAuthBinding(supabaseAdmin, child, authUser.id);
      const updateFields: any = {
        password: generatedPassword,
        email_confirm: true,
        user_metadata: { nome: child.nome, role: "filho" },
      };

      if (String(authUser.email || "").toLowerCase() !== fakeEmail) {
        updateFields.email = fakeEmail;
      }

      const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(authUser.id, updateFields);
      if (updateError) throw updateError;

      await cleanupShadowFilhoPerfilLider(supabaseAdmin, authUser.id);

      const session = await issueFilhoSession(fakeEmail, generatedPassword);
      await auditFilhoLoginSuccess(req, { ...child, user_id: authUser.id }, method);
      return sendJson(res, 200, session);
    }

    const { data: newUser, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email: fakeEmail,
      password: generatedPassword,
      email_confirm: true,
      user_metadata: { nome: child.nome, role: "filho" },
    });

    if (createError) {
      const msg = String(createError.message || "").toLowerCase();
      if (msg.includes("already")) {
        const recovered = await resolveFilhoAuthUser(supabaseAdmin, child, childIdRaw);
        if (recovered && !(await isZeladorAuthUser(supabaseAdmin, recovered))) {
          await confirmMemberAuthBinding(supabaseAdmin, child, recovered.id);
          const { error: retryUpdateError } = await supabaseAdmin.auth.admin.updateUserById(recovered.id, {
            password: generatedPassword,
            email: fakeEmail,
            email_confirm: true,
            user_metadata: { nome: child.nome, role: "filho" },
          });
          if (retryUpdateError) throw retryUpdateError;
          await cleanupShadowFilhoPerfilLider(supabaseAdmin, recovered.id);
          const session = await issueFilhoSession(fakeEmail, generatedPassword);
          await auditFilhoLoginSuccess(req, { ...child, user_id: recovered.id });
          return sendJson(res, 200, session);
        }
      }
      throw createError;
    }

    await confirmMemberAuthBinding(supabaseAdmin, child, newUser.user.id);

    await cleanupShadowFilhoPerfilLider(supabaseAdmin, newUser.user.id);

    const session = await issueFilhoSession(fakeEmail, generatedPassword);
    await auditFilhoLoginSuccess(req, { ...child, user_id: newUser.user.id }, method);
    return sendJson(res, 200, session);
  } catch (error: any) {
    console.error("[AUTH] Erro no Login do Filho:", error);
    return sendJson(res, 500, { error: safeErrorMessage(error, "Erro ao processar login.") });
  }
}
