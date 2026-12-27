import type { Express, Request, Response } from "express";
import { registerMaintenanceNoticeRoutes } from "./lib/maintenanceNoticeRoutes.js";
import { ListObjectsV2Command, type S3Client } from "@aws-sdk/client-s3";
import { getConsoleAdminEmailAllowlist, isConsoleGlobalAdmin } from "./lib/consoleAdmin.js";
import {
  CONSOLE_ADMIN_INSTANCE_NAME,
  createInstanceWithPairingCode,
  getConsoleInstanceStatus,
  logoutEvolutionInstanceByName,
} from "../src/services/evolution.service.js";
import { sendEvolutionTextQueued } from "./lib/evolutionSendQueue.js";
import {
  dispatchZeladorWelcomeWhatsApp,
  loadWelcomeMessageConfig,
  normalizeBrazilMsisdn,
  renderWelcomeMessage,
  saveWelcomeMessageConfig,
  WELCOME_MESSAGE_DEFAULT,
} from "./lib/welcomeMessage.js";
import {
  handleAdminAuditLogs,
  handleAdminActivity,
  handleAdminOverview,
} from "./lib/adminConsoleHandlers.js";
import { handleAdminR2Usage } from "./lib/adminConsoleR2.js";
import { logEvent } from "./lib/auditLog.js";
import { createAuditLog } from "./lib/createAuditLog.js";
import { getBearerToken } from "./lib/requireAuth.js";
import { scanUrl } from "./lib/audit/scan.js";
import { safeErrorMessage } from "./lib/safeError.js";
import { dnsReport } from "./lib/audit/dns.js";
import { runPsi } from "./lib/audit/psi.js";
import { checkLinks } from "./lib/audit/links.js";
import { validateHreflang } from "./lib/audit/hreflang.js";
import { runFullAudit, type AuditTargetRow } from "./lib/audit/runFull.js";
import { sendAuditWebhook } from "./lib/audit/webhook.js";
import {
  broadcastPlatformPush,
  broadcastWhatsAppToLeaders,
  buildFinancialReport,
  publishGlobalNotice,
} from "./lib/adminQuickActions.js";
import {
  archiveAdminInboxConversation,
  listAdminInboxConversations,
  listAdminInboxMessages,
  markAdminInboxRead,
  replyAdminInboxMessage,
} from "./lib/adminWhatsAppInbox.js";
import type { AdminConsoleRouteDeps } from "./lib/adminConsoleDeps.js";
import { generateSecureAccessPassword } from "./lib/accessPassword.js";
import { validateStrongPassword } from "../lib/passwordPolicy.js";
import { rejectCompromisedPassword } from "./lib/pwnedPassword.js";
import { registerDiretorioClaimAdminRoutes } from "./lib/diretorioClaimAdminRoutes.js";
import { registerAdminSupportRoutes } from "./lib/supportRoutes.js";
import { registerAdminPaymentRoutes } from "./lib/adminPaymentRoutes.js";
import { registerFeatureFailureRoutes } from "./lib/featureFailureMonitor.js";
import { handleSecurityAudit, securityAuditRange, SECURITY_SOURCES } from "./lib/adminSecurityAudit.js";
import { isIP } from "node:net";

type VerifyUser = (token: string) => Promise<{ user: any; error: any }>;

/** PostgREST: tabela inexistente ou cache de schema desactualizado */
function isMissingOrUnknownTable(err: { message?: string; details?: string; code?: string } | null | undefined, tableHint: string): boolean {
  const m = `${String(err?.message || "")} ${String(err?.details || "")}`.toLowerCase();
  const t = tableHint.toLowerCase().replace(/^public\./, "");
  if (!m.includes(t)) return false;
  return (
    /schema cache|does not exist|could not find|undefined relation|unknown table|not find the table|pgrst/i.test(m) ||
    String(err?.code || "") === "PGRST205"
  );
}

export type { AdminConsoleRouteDeps } from "./lib/adminConsoleDeps.js";

function logConsoleUnauthorized(
  deps: AdminConsoleRouteDeps,
  req: Request,
  reason: string,
  extra?: Record<string, unknown>
) {
  void createAuditLog(deps.supabaseAdmin, req, "auth.unauthorized_attempt", "failed", null, {
    scope: "admin-console",
    path: req.path,
    method: req.method,
    reason,
    ...extra,
  });
}

async function requireConsoleAdmin(
  deps: AdminConsoleRouteDeps,
  req: Request,
  res: Response
): Promise<{ user: any } | null> {
  const token = getBearerToken(req);
  if (!token || token === "undefined" || token === "null") {
    logConsoleUnauthorized(deps, req, token ? "invalid_token_literal" : "missing_authorization");
    res.status(401).json({ error: token ? "Token inválido" : "Não autorizado" });
    return null;
  }
  const { user, error: authError } = await deps.verifyUser(token);
  if (authError || !user) {
    logConsoleUnauthorized(deps, req, "invalid_session", {
      authError: authError?.message ? String(authError.message).slice(0, 200) : undefined,
    });
    res.status(401).json({ error: "Sessão inválida" });
    return null;
  }
  const ok = await isConsoleGlobalAdmin(deps.supabaseAdmin, user);
  if (!ok) {
    const allow = getConsoleAdminEmailAllowlist();
    const userEmail = String(user.email || "").trim().toLowerCase();
    logConsoleUnauthorized(deps, req, "forbidden_not_global_admin", {
      userId: user.id,
      userEmail,
    });
    console.warn(
      `[admin-console] ACESSO NEGADO | userId=${user.id} | userEmail="${userEmail}" | allowlist=[${allow.join(", ")}] | path=${req.path}`
    );
    res.status(403).json({
      error: "Acesso negado ao console administrativo",
    });
    return null;
  }
  return { user };
}

export function registerAdminConsoleRoutes(app: Express, deps: AdminConsoleRouteDeps) {
  registerMaintenanceNoticeRoutes(app, deps, (req, res) => requireConsoleAdmin(deps, req, res));
  registerDiretorioClaimAdminRoutes(app, deps, (req, res) => requireConsoleAdmin(deps, req, res));
  registerAdminSupportRoutes(app, deps.supabaseAdmin, (req, res) => requireConsoleAdmin(deps, req, res));
  registerAdminPaymentRoutes(app, deps, (req, res) => requireConsoleAdmin(deps, req, res));
  registerFeatureFailureRoutes(app, deps, (req, res) => requireConsoleAdmin(deps, req, res));

  app.get("/api/admin-console/whatsapp-deliveries/summary", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { summarizeWhatsAppDeliveries } = await import("./lib/whatsappDeliveryAdmin.js");
      res.json(await summarizeWhatsAppDeliveries(deps.supabaseAdmin));
    } catch (error: unknown) {
      res.status(500).json({ error: safeErrorMessage(error, "Erro ao resumir os envios WhatsApp.") });
    }
  });

  app.get("/api/admin-console/whatsapp-deliveries", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { listWhatsAppDeliveries } = await import("./lib/whatsappDeliveryAdmin.js");
      res.json(await listWhatsAppDeliveries(deps.supabaseAdmin, {
        status: String(req.query.status || ""),
        source: String(req.query.source || ""),
        q: String(req.query.q || ""),
        limit: Number(req.query.limit || 80),
        offset: Number(req.query.offset || 0),
      }));
    } catch (error: unknown) {
      res.status(500).json({ error: safeErrorMessage(error, "Erro ao carregar os envios WhatsApp.") });
    }
  });

  app.get("/api/admin-console/whatsapp-deliveries/:id", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "").trim();
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: "Mensagem inválida." });
    try {
      const { getWhatsAppDelivery } = await import("./lib/whatsappDeliveryAdmin.js");
      res.json(await getWhatsAppDelivery(deps.supabaseAdmin, id));
    } catch (error: any) {
      res.status(Number(error?.status) || 500).json({
        error: safeErrorMessage(error, "Erro ao carregar os detalhes da mensagem."),
      });
    }
  });

  app.post("/api/admin-console/whatsapp-deliveries/:id/retry", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "").trim();
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: "Mensagem inválida." });
    try {
      const { retryWhatsAppDelivery } = await import("./lib/whatsappDeliveryAdmin.js");
      const result = await retryWhatsAppDelivery(deps.supabaseAdmin, id, ctx.user.id);
      void logEvent(deps.supabaseAdmin, {
        eventType: "whatsapp.delivery.retry",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "whatsapp_delivery",
        targetId: id,
        description: "Reenvio manual de mensagem WhatsApp.",
        metadata: { newDeliveryId: result.deliveryId, wamid: result.messageId },
        req,
      });
      res.json({ success: true, ...result });
    } catch (error: any) {
      res.status(Number(error?.status) || 500).json({
        error: safeErrorMessage(error, "Não foi possível reenviar a mensagem."),
      });
    }
  });

  app.get("/api/admin-console/session", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    res.json({
      ok: true,
      user: { id: ctx.user.id, email: ctx.user.email },
    });
  });

  app.get("/api/admin-console/overview", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      res.json(await handleAdminOverview(deps.supabaseAdmin));
    } catch (e: any) {
      console.error("[admin-console/overview]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro interno") });
    }
  });

  /** Ranking acumulado de interesse: mapa, Google e contato por WhatsApp. */
  app.get("/api/admin-console/profile-ranking", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;

    try {
      const counts = new Map<string, { visits: number; googleVisits: number; directoryClicks: number; whatsappClicks: number }>();
      const pageSize = 1000;
      let offset = 0;

      while (true) {
        const { data, error } = await deps.supabaseAdmin
          .from("access_logs")
          .select("target_id, event_type, metadata")
          .in("event_type", ["directory.profile_click", "directory.profile_google_view", "directory.whatsapp_click"])
          .eq("target_type", "directory_terreiro")
          .range(offset, offset + pageSize - 1);

        if (error) {
          if (isMissingOrUnknownTable(error, "access_logs")) {
            return res.json({ items: [], totalClicks: 0, totalGoogleVisits: 0, totalWhatsappClicks: 0, profilesWithViews: 0 });
          }
          throw error;
        }

        const rows = data || [];
        for (const row of rows) {
          const terreiroId = String(row.target_id || "").trim();
          if (!terreiroId) continue;
          const current = counts.get(terreiroId) || { visits: 0, googleVisits: 0, directoryClicks: 0, whatsappClicks: 0 };
          const metadata = row.metadata && typeof row.metadata === "object" ? row.metadata as Record<string, unknown> : {};
          const fromGoogle = row.event_type === "directory.profile_google_view" || (row.event_type !== "directory.whatsapp_click" && (metadata.google === true || String(metadata.channel || "").startsWith("google_")));
          current.visits += 1;
          if (fromGoogle) current.googleVisits += 1;
          if (row.event_type === "directory.profile_click") current.directoryClicks += 1;
          if (row.event_type === "directory.whatsapp_click") current.whatsappClicks += 1;
          counts.set(terreiroId, current);
        }
        if (rows.length < pageSize) break;
        offset += pageSize;
      }

      const terreiroIds = [...counts.keys()];
      const names = new Map<string, string>();
      for (let start = 0; start < terreiroIds.length; start += 200) {
        const ids = terreiroIds.slice(start, start + 200);
        const { data, error } = await deps.supabaseAdmin
          .from("terreiros_diretorio")
          .select("id, nome")
          .in("id", ids);
        if (error) throw error;
        for (const row of data || []) {
          names.set(String(row.id), String(row.nome || "Terreiro sem nome").trim());
        }
      }

      const items = terreiroIds
        .map((terreiroId) => ({
          terreiroId,
          terreiro: names.get(terreiroId) || "Terreiro sem nome",
          visits: counts.get(terreiroId)?.visits || 0,
          googleVisits: counts.get(terreiroId)?.googleVisits || 0,
          directoryClicks: counts.get(terreiroId)?.directoryClicks || 0,
          whatsappClicks: counts.get(terreiroId)?.whatsappClicks || 0,
        }))
        .sort((a, b) => b.visits - a.visits || b.googleVisits - a.googleVisits || b.whatsappClicks - a.whatsappClicks || a.terreiro.localeCompare(b.terreiro, "pt-BR"));

      res.setHeader("Cache-Control", "private, no-store");
      res.json({
        items,
        totalClicks: items.reduce((total, item) => total + item.visits, 0),
        totalGoogleVisits: items.reduce((total, item) => total + item.googleVisits, 0),
        totalWhatsappClicks: items.reduce((total, item) => total + item.whatsappClicks, 0),
        profilesWithViews: items.length,
      });
    } catch (e: any) {
      console.error("[admin-console/profile-ranking]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao carregar ranking de perfis.") });
    }
  });

  /** Visitas do site público agrupadas por mês civil, incluindo meses já encerrados. */
  app.get("/api/admin-console/visitor-months", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;

    try {
      const { fetchPublicSiteMonthlyTraffic } = await import("./lib/publicSiteMonthlyTraffic.js");
      const traffic = await fetchPublicSiteMonthlyTraffic(deps.supabaseAdmin);
      res.setHeader("Cache-Control", "private, no-store");
      res.json(traffic);
    } catch (e: any) {
      console.error("[admin-console/visitor-months]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao carregar visitas mensais.") });
    }
  });

  /**
   * Detalhe completo de um terreiro: perfil + assinatura + filhos + uso de R2 (storage)
   * pelo prefixo do tenant. Usado pelo drawer do painel admin.
   */
  app.get("/api/admin-console/tenant/:id", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "").trim();
    if (!id) return res.status(400).json({ error: "id obrigatório" });

    try {
      const [profileRes, subRes, authUser, childrenRes] = await Promise.all([
        deps.supabaseAdmin
          .from("perfil_lider")
          .select("id, tenant_id, email, nome_terreiro, cargo, role, is_admin_global, is_blocked, deleted_at, foto_url, updated_at")
          .eq("id", id)
          .maybeSingle(),
        deps.supabaseAdmin
          .from("subscriptions")
          .select("id, plan, status, expires_at")
          .eq("id", id)
          .maybeSingle(),
        deps.supabaseAdmin.auth.admin.getUserById(id).catch(() => ({ data: null, error: null })),
        deps.supabaseAdmin
          .from("filhos_de_santo")
          .select("id, nome, status, cargo, foto_url, data_entrada")
          .or(`lider_id.eq.${id},tenant_id.eq.${id}`)
          .limit(500),
      ]);

      if (profileRes.error) throw profileRes.error;
      if (subRes.error) throw subRes.error;
      if (childrenRes.error) throw childrenRes.error;

      const profile = profileRes.data;
      const sub = subRes.data;
      const authMeta = (authUser as any)?.data?.user ?? null;
      const children = childrenRes.data || [];

      // Uso de R2 pelo prefixo do tenant (apenas se R2 configurado).
      let storage: { configured: boolean; objects?: number; bytes?: number; mb?: number; truncated?: boolean } = {
        configured: false,
      };
      if (deps.r2Client && deps.r2Bucket) {
        try {
          let objects = 0;
          let bytes = 0;
          let token: string | undefined;
          let truncated = false;
          const prefix = `${id}/`;
          const HARD_CAP = 5000;
          do {
            const out = await deps.r2Client.send(
              new ListObjectsV2Command({
                Bucket: deps.r2Bucket,
                Prefix: prefix,
                MaxKeys: 1000,
                ContinuationToken: token,
              })
            );
            for (const o of out.Contents || []) {
              objects += 1;
              bytes += o.Size || 0;
              if (objects >= HARD_CAP) {
                truncated = !!out.IsTruncated;
                break;
              }
            }
            if (objects >= HARD_CAP) break;
            token = out.IsTruncated ? out.NextContinuationToken : undefined;
            if (!token) break;
          } while (true);
          storage = {
            configured: true,
            objects,
            bytes,
            mb: Math.round((bytes / (1024 * 1024)) * 100) / 100,
            truncated,
          };
        } catch (storageErr: any) {
          console.warn("[admin-console/tenant] storage lookup:", storageErr?.message || storageErr);
          storage = { configured: true, objects: 0, bytes: 0, mb: 0 };
        }
      }

      res.json({
        profile: profile
          ? {
              id: profile.id,
              tenant_id: profile.tenant_id,
              email: profile.email,
              nome_terreiro: profile.nome_terreiro,
              cargo: profile.cargo,
              role: profile.role,
              is_admin_global: profile.is_admin_global,
              is_blocked: profile.is_blocked,
              deleted_at: profile.deleted_at,
              foto_url: profile.foto_url,
              updated_at: profile.updated_at,
            }
          : null,
        auth: authMeta
          ? {
              id: authMeta.id,
              email: authMeta.email,
              phone: authMeta.phone,
              created_at: authMeta.created_at,
              last_sign_in_at: authMeta.last_sign_in_at,
              user_metadata: authMeta.user_metadata || {},
            }
          : null,
        subscription: sub
          ? {
              plan: sub.plan,
              status: sub.status,
              expires_at: sub.expires_at,
            }
          : null,
        childrenCount: children.length,
        children: children.slice(0, 50),
        storage,
      });
    } catch (e: any) {
      console.error("[admin-console/tenant detail]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao buscar tenant") });
    }
  });

  /**
   * Regenera a senha de um terreiro. Como a senha original do Supabase Auth não pode ser
   * recuperada (é hash), o admin pode gerar uma nova senha numérica de 8 dígitos.
   * Útil quando o zelador perde a senha inicial.
   */
  /**
   * Ajusta o role de um tenant especifico (admin <-> filho). O app inteiro so
   * distingue 'filho' do resto, mas valores inconsistentes (ex.: 'user') ficam
   * mostrando esquisito no painel.
   */
  app.post("/api/admin-console/tenant/:id/set-role", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "").trim();
    const rawRole = String((req.body || {}).role || "").toLowerCase().trim();
    const role = rawRole === "filho" ? "filho" : "admin";
    if (!id) return res.status(400).json({ error: "id obrigatório" });
    try {
      const { data, error } = await deps.supabaseAdmin
        .from("perfil_lider")
        .update({ role, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select("id, role")
        .single();
      if (error) throw error;
      void logEvent(deps.supabaseAdmin, {
        eventType: "tenant.role-set",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "tenant",
        targetId: id,
        description: `Role definido como ${role}.`,
        metadata: { role },
        req,
      });
      res.json({ ok: true, role: data?.role || role });
    } catch (e: any) {
      console.error("[admin-console/tenant:set-role]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao atualizar role.") });
    }
  });

  /**
   * Normaliza role de todos os perfil_lider: qualquer não-filho vira 'admin'.
   * Equivalente em runtime à migration SQL 20260514120000_normalize_perfil_lider_role.sql,
   * mas pode ser disparada do painel sem rodar SQL manual.
   */
  app.post("/api/admin-console/maintenance/normalize-roles", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { data: pre, error: preErr } = await deps.supabaseAdmin
        .from("perfil_lider")
        .select("id, role");
      if (preErr) throw preErr;
      const inconsistent = (pre || []).filter((r: any) => {
        const v = String(r.role || "").toLowerCase().trim();
        return v !== "filho" && v !== "admin";
      });
      if (inconsistent.length === 0) {
        return res.json({ ok: true, updated: 0, total: (pre || []).length });
      }
      const ids = inconsistent.map((r: any) => r.id);
      const { error: updErr } = await deps.supabaseAdmin
        .from("perfil_lider")
        .update({ role: "admin", updated_at: new Date().toISOString() })
        .in("id", ids);
      if (updErr) throw updErr;
      void logEvent(deps.supabaseAdmin, {
        eventType: "maintenance.normalize-roles",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "maintenance",
        description: `Normalizados ${ids.length} perfil_lider para role='admin'.`,
        metadata: { updatedIds: ids.slice(0, 50), total: (pre || []).length },
        req,
      });
      res.json({ ok: true, updated: ids.length, total: (pre || []).length });
    } catch (e: any) {
      console.error("[admin-console/maintenance/normalize-roles]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao normalizar roles.") });
    }
  });

  app.post("/api/admin-console/tenant/:id/reset-password", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "").trim();
    if (!id) return res.status(400).json({ error: "id obrigatório" });

    try {
      const newPassword = generateSecureAccessPassword();

      const { error: updErr } = await deps.supabaseAdmin.auth.admin.updateUserById(id, {
        password: newPassword,
      });
      if (updErr) throw updErr;

      void logEvent(deps.supabaseAdmin, {
        eventType: "tenant.password-reset",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "tenant",
        targetId: id,
        tenantId: id,
        description: `Senha do terreiro ${id} redefinida pelo admin.`,
        req,
      });

      res.json({ success: true, password: newPassword });
    } catch (e: any) {
      console.error("[admin-console/tenant reset-password]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao redefinir senha") });
    }
  });

  app.get("/api/admin-console/security-audit", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;

    const range = securityAuditRange(req.query.date);
    const source = req.query.source;
    const severity = req.query.severity;
    const ip = req.query.ip;
    const page = req.query.page == null ? 0 : Number(req.query.page);
    if (!range || (source != null && (typeof source !== "string" || !SECURITY_SOURCES.includes(source))) ||
        (severity != null && !["info", "medium", "high", "critical"].includes(String(severity))) ||
        (ip != null && (typeof ip !== "string" || !isIP(ip))) || !Number.isInteger(page) || page < 0 || page > 1000) {
      return res.status(400).json({ error: "Filtro de auditoria inválido." });
    }
    try {
      res.json(await handleSecurityAudit(deps.supabaseAdmin, range, source, {
        severity: severity == null ? undefined : String(severity),
        ip: typeof ip === "string" ? ip : undefined, page,
      }));
    } catch (error) {
      console.warn("[admin-security-audit] leitura indisponível", error instanceof Error ? error.name : "erro desconhecido");
      res.status(503).json({ error: "Auditoria de segurança temporariamente indisponível." });
    }
  });

  app.get("/api/admin-console/audit-logs", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(req.query || {})) {
        if (v != null) qs.set(k, String(Array.isArray(v) ? v[0] : v));
      }
      res.json(await handleAdminAuditLogs(deps.supabaseAdmin, qs));
    } catch (e: any) {
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao ler audit_logs.") });
    }
  });

  app.get("/api/admin-console/access-logs", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const limit = Math.min(500, Math.max(1, Number(req.query.limit || 100)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const filterType = String(req.query.eventType || "").trim();
    const filterTenant = String(req.query.tenantId || "").trim();
    const filterUser = String(req.query.userId || "").trim();

    const FALLBACK_COLUMNS = "id, user_id, ip, city, region, country, user_agent, created_at";
    const FULL_COLUMNS =
      "id, created_at, event_type, user_id, user_email, target_type, target_id, description, ip, user_agent, city, region, country, metadata, tenant_id";

    try {
      let rows: any[] | null = [];
      let usingFullSchema = true;

      const runQuery = async (cols: string) => {
        let q = deps.supabaseAdmin.from("access_logs").select(cols);
        if (filterType) q = q.eq("event_type", filterType);
        if (filterTenant) q = q.eq("tenant_id", filterTenant);
        if (filterUser) q = q.eq("user_id", filterUser);
        return q.order("created_at", { ascending: false }).range(offset, offset + limit - 1);
      };

      try {
        const q = await runQuery(FULL_COLUMNS);
        if (q.error && isMissingOrUnknownTable(q.error, "access_logs")) {
          return res.json({
            rows: [],
            emailByUser: {},
            accessLogsAvailable: false,
            notice:
              "A tabela access_logs não existe neste projecto Supabase. Aplique supabase/migrations/20260513192500_access_logs.sql.",
          });
        }
        if (q.error) {
          const msg = String(q.error.message || "").toLowerCase();
          // Esquema antigo (sem event_type/description/etc.) — cai no fallback.
          if (/column .* does not exist|could not find the .* column/.test(msg)) {
            usingFullSchema = false;
          } else {
            throw q.error;
          }
        } else {
          rows = q.data;
        }
      } catch (readErr: any) {
        if (isMissingOrUnknownTable(readErr, "access_logs")) {
          return res.json({
            rows: [],
            emailByUser: {},
            accessLogsAvailable: false,
            notice:
              "A tabela access_logs não existe neste projecto Supabase. Aplique supabase/migrations/20260513192500_access_logs.sql.",
          });
        }
        const msg = String(readErr?.message || "").toLowerCase();
        if (/column .* does not exist|could not find the .* column/.test(msg)) {
          usingFullSchema = false;
        } else {
          throw readErr;
        }
      }

      if (!usingFullSchema) {
        const q = await runQuery(FALLBACK_COLUMNS);
        if (q.error) throw q.error;
        rows = q.data;
      }

      const ids = [...new Set((rows || []).map((r: any) => r.user_id).filter(Boolean))];
      let emailByUser: Record<string, string> = {};
      if (ids.length) {
        const { data: profs } = await deps.supabaseAdmin
          .from("perfil_lider")
          .select("id, email")
          .in("id", ids);
        for (const p of profs || []) {
          emailByUser[(p as any).id] = (p as any).email || "";
        }
      }

      // Lista de tipos disponíveis (para popular o filtro do front).
      let eventTypes: string[] = [];
      if (usingFullSchema) {
        try {
          const { data: distinct } = await deps.supabaseAdmin
            .from("access_logs")
            .select("event_type")
            .not("event_type", "is", null)
            .limit(1000);
          const set = new Set<string>();
          for (const r of distinct || []) set.add(String((r as any).event_type || ""));
          eventTypes = [...set].filter(Boolean).sort();
        } catch {
          eventTypes = [];
        }
      }

      res.json({
        rows: rows || [],
        emailByUser,
        accessLogsAvailable: true,
        schema: usingFullSchema ? "full" : "legacy",
        eventTypes,
      });
    } catch (e: any) {
      res.status(500).json({ error: safeErrorMessage(e, "Tabela access_logs indisponível ou erro ao ler.") });
    }
  });

  app.get("/api/admin-console/r2-usage", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    if (!deps.r2Client || !deps.r2Bucket) {
      return res.json({
        configured: false,
        message: "R2 não configurado (R2_S3_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME).",
      });
    }
    const cap = Math.min(50000, Math.max(500, Number(req.query.maxKeys || 8000)));
    try {
      res.json(await handleAdminR2Usage(deps.r2Client, deps.r2Bucket, cap));
    } catch (e: any) {
      console.error("[admin-console/r2-usage]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao listar R2") });
    }
  });

  app.post("/api/admin-console/create-demo", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const email = String((req.body || {}).email || "").trim().toLowerCase();
    const password = String((req.body || {}).password || "").trim();
    const nome_terreiro = String((req.body || {}).nome_terreiro || "Terreiro Demonstração").trim();
    const nome_zelador = String((req.body || {}).nome_zelador || "Zelador Demo").trim();
    if (!email || !password) {
      return res.status(400).json({ error: "email e password são obrigatórios" });
    }
    const passwordCheck = validateStrongPassword(password);
    if (passwordCheck.ok === false) {
      return res.status(400).json({ error: passwordCheck.message });
    }
    try {
      await rejectCompromisedPassword(password);
      const demoDays = Math.min(90, Math.max(3, Number((req.body || {}).demoDays || 14)));
      const expires = new Date();
      expires.setDate(expires.getDate() + demoDays);

      const { data: created, error: cErr } = await deps.supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { nome_terreiro, nome_zelador, plan: "premium", observacao: "conta_demo" },
      });
      if (cErr) {
        if (!String(cErr.message || "").toLowerCase().includes("registered")) throw cErr;
        return res.status(409).json({ error: "E-mail já registado na Auth." });
      }
      const u = created!.user;

      await deps.supabaseAdmin.from("subscriptions").upsert(
        {
          id: u.id,
          plan: "premium",
          status: "active",
          expires_at: expires.toISOString(),
        },
        { onConflict: "id" }
      );

      await deps.supabaseAdmin.from("perfil_lider").upsert(
        {
          id: u.id,
          email,
          nome_terreiro,
          cargo: nome_zelador,
          role: "admin",
          tenant_id: u.id,
          is_blocked: false,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      );

      void logEvent(deps.supabaseAdmin, {
        eventType: "demo.created",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "tenant",
        targetId: u.id,
        tenantId: u.id,
        description: `Conta demo criada para ${email} (válida até ${expires.toISOString().split("T")[0]}).`,
        metadata: { email, nome_terreiro, nome_zelador, demoDays },
        req,
      });

      res.json({
        success: true,
        user: { id: u.id, email: u.email },
        demoExpiresAt: expires.toISOString(),
      });
    } catch (e: any) {
      console.error("[admin-console/create-demo]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao criar demo") });
    }
  });

  // WhatsApp compartilhado AxéCloud (Evolution Baileys) — instância única axecloud_console_admin
  app.get("/api/admin-console/whatsapp/status", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const out = await getConsoleInstanceStatus(CONSOLE_ADMIN_INSTANCE_NAME);
      res.json({
        instanceName: CONSOLE_ADMIN_INSTANCE_NAME,
        channel: "official",
        integration: "WHATSAPP-BAILEYS",
        ...out,
      });
    } catch (e: any) {
      console.error("[admin-console/whatsapp/status]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao consultar status") });
    }
  });

  app.post("/api/admin-console/whatsapp/connect", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const phone = String((req.body || {}).phone || "").trim();
    if (!phone || phone.replace(/\D/g, "").length < 10) {
      return res.status(400).json({ error: "Informe o número com DDD (ex.: 11 91234-5678)." });
    }
    try {
      const current = await getConsoleInstanceStatus(CONSOLE_ADMIN_INSTANCE_NAME);
      if (current.status === "CONNECTED") {
        return res.json({
          alreadyConnected: true,
          instanceName: CONSOLE_ADMIN_INSTANCE_NAME,
          number: current.number,
          message: "WhatsApp do console já está conectado.",
        });
      }
      const out = await createInstanceWithPairingCode(CONSOLE_ADMIN_INSTANCE_NAME, phone);
      void logEvent(deps.supabaseAdmin, {
        eventType: "whatsapp.connect-requested",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "whatsapp",
        targetId: CONSOLE_ADMIN_INSTANCE_NAME,
        description: `Admin solicitou pareamento do WhatsApp para ${phone}.`,
        metadata: { phone },
        req,
      });
      res.json({ ...out, message: "Use o código abaixo no WhatsApp do dispositivo." });
    } catch (e: any) {
      console.error("[admin-console/whatsapp/connect]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao gerar pairing code") });
    }
  });

  app.post("/api/admin-console/whatsapp/logout", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      await logoutEvolutionInstanceByName(CONSOLE_ADMIN_INSTANCE_NAME);
      void logEvent(deps.supabaseAdmin, {
        eventType: "whatsapp.disconnect",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "whatsapp",
        targetId: CONSOLE_ADMIN_INSTANCE_NAME,
        description: "Admin desconectou o WhatsApp do console.",
        req,
      });
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[admin-console/whatsapp/logout]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao desconectar") });
    }
  });

  // -------------- Boas-vindas automáticas (criar terreiro) --------------------
  app.get("/api/admin-console/welcome-message", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const cfg = await loadWelcomeMessageConfig(deps.supabaseAdmin);
      res.json({ ...cfg, defaults: WELCOME_MESSAGE_DEFAULT });
    } catch (e: any) {
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao carregar mensagem") });
    }
  });

  app.post("/api/admin-console/welcome-message", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const saved = await saveWelcomeMessageConfig(deps.supabaseAdmin, {
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        template: typeof body.template === "string" ? body.template : undefined,
        loginUrl: typeof body.loginUrl === "string" ? body.loginUrl : undefined,
        signature: typeof body.signature === "string" ? body.signature : undefined,
      });
      void logEvent(deps.supabaseAdmin, {
        eventType: "welcome-message.updated",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "global_settings",
        targetId: "welcome_message",
        description: "Admin actualizou a mensagem de boas-vindas do WhatsApp.",
        metadata: {
          enabled: saved.enabled,
          loginUrl: saved.loginUrl,
          templatePreview: String(saved.template || "").slice(0, 120),
        },
        req,
      });
      res.json(saved);
    } catch (e: any) {
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao guardar mensagem") });
    }
  });

  app.post("/api/admin-console/welcome-message/test", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const phone = String(body.phone || "").trim();
    if (!phone) return res.status(400).json({ error: "Informe o número de destino." });
    const msisdn = normalizeBrazilMsisdn(phone);
    if (!msisdn) return res.status(400).json({ error: "Número inválido." });
    try {
      const cfg = await loadWelcomeMessageConfig(deps.supabaseAdmin);
      const text = renderWelcomeMessage(cfg.template, {
        nome_terreiro: String(body.nome_terreiro || "Terreiro Exemplo"),
        nome_zelador: String(body.nome_zelador || "Zelador Exemplo"),
        email: String(body.email || "exemplo@email.com"),
        senha: String(body.senha || "Senha-Demonstracao-123"),
        site: cfg.loginUrl,
        assinatura: cfg.signature,
      });
      const out = await dispatchZeladorWelcomeWhatsApp({
        msisdn,
        freeText: text,
        nome_zelador: String(body.nome_zelador || "Zelador Exemplo"),
        nome_terreiro: String(body.nome_terreiro || "Terreiro Exemplo"),
        email: String(body.email || "exemplo@email.com"),
        senha: String(body.senha || "Senha-Demonstracao-123"),
        site: cfg.loginUrl,
      });
      res.json({ success: true, msisdn, ...out });
    } catch (e: any) {
      console.error("[admin-console/welcome-message/test]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao enviar teste") });
    }
  });

  app.post("/api/admin-console/whatsapp/test-message", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const rawPhone = String((req.body || {}).phone || "").trim();
    const text =
      String((req.body || {}).text || "").trim() ||
      "AxéCloud Console — teste de mensagem. Se você recebeu isto, o WhatsApp do administrador está conectado.";
    if (!rawPhone) return res.status(400).json({ error: "Informe o número de destino." });
    let phoneDigits = rawPhone.replace(/\D/g, "");
    if (!phoneDigits.startsWith("55")) phoneDigits = `55${phoneDigits}`;
    try {
      const out = await sendEvolutionTextQueued(CONSOLE_ADMIN_INSTANCE_NAME, phoneDigits, text);
      void logEvent(deps.supabaseAdmin, {
        eventType: "whatsapp.test-message",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "whatsapp",
        targetId: CONSOLE_ADMIN_INSTANCE_NAME,
        description: `Admin enviou mensagem de teste para ${phoneDigits}.`,
        metadata: { phone: phoneDigits, textPreview: text.slice(0, 120) },
        req,
      });
      res.json({ success: true, ...out });
    } catch (e: any) {
      console.error("[admin-console/whatsapp/test-message]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao enviar mensagem") });
    }
  });

  // -------------- Disparo Meta templates → zeladores --------------------
  app.get("/api/admin-console/meta-templates/catalog", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { ADMIN_META_ZELADOR_TEMPLATES } = await import("./lib/adminMetaTemplateCatalog.js");
      const { isMetaCloudDirectConfigured } = await import("./lib/metaCloudSend.js");
      res.json({ templates: ADMIN_META_ZELADOR_TEMPLATES, metaConfigured: isMetaCloudDirectConfigured() });
    } catch (e: any) {
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao carregar templates") });
    }
  });

  app.get("/api/admin-console/meta-templates/recipients", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const filterRaw = String(req.query.filter || "all").trim().toLowerCase();
    const filter =
      filterRaw === "trial" || filterRaw === "expiring_14" ? filterRaw : ("all" as const);
    try {
      const { listAdminMetaTemplateRecipients } = await import("./lib/adminMetaTemplateDispatch.js");
      const out = await listAdminMetaTemplateRecipients(deps.supabaseAdmin, filter);
      res.json(out);
    } catch (e: any) {
      console.error("[admin-console/meta-templates/recipients]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao listar terreiros") });
    }
  });

  app.get("/api/admin-console/meta-templates/dispatch-log", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const limit = Number(req.query.limit || 40);
    try {
      const { listAdminMetaDispatchLog } = await import("./lib/adminMetaTemplateDispatch.js");
      const rows = await listAdminMetaDispatchLog(deps.supabaseAdmin, limit);
      res.json({ rows });
    } catch (e: any) {
      console.error("[admin-console/meta-templates/dispatch-log]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao carregar histórico") });
    }
  });

  app.post("/api/admin-console/meta-templates/send", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const templateId = String(body.templateId || "").trim();
    const tenantIds = Array.isArray(body.tenantIds)
      ? body.tenantIds.map((id) => String(id || "").trim()).filter(Boolean)
      : [];
    const manualValues =
      body.manualValues && typeof body.manualValues === "object" && !Array.isArray(body.manualValues)
        ? (body.manualValues as Record<string, string>)
        : {};
    if (!templateId) return res.status(400).json({ error: "Selecione um template." });
    try {
      const { sendAdminMetaTemplateDispatch } = await import("./lib/adminMetaTemplateDispatch.js");
      const result = await sendAdminMetaTemplateDispatch(deps.supabaseAdmin, {
        templateId,
        tenantIds,
        manualValues,
      });
      void logEvent(deps.supabaseAdmin, {
        eventType: "meta-template.dispatch",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "global",
        description: `Template ${templateId}: ${result.sent} enviados, ${result.failed} falhas.`,
        metadata: { templateId, sent: result.sent, failed: result.failed },
        req,
      });
      res.json({ success: true, ...result });
    } catch (e: any) {
      const status = Number(e?.status) || 500;
      console.error("[admin-console/meta-templates/send]", e);
      res.status(status).json({ error: safeErrorMessage(e, "Falha ao enviar template") });
    }
  });

  // -------------- Cobrança manual de mensalidades --------------------
  app.get("/api/admin-console/mensalidades/tenants", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { listAdminMensalidadeTenants } = await import("./lib/adminMensalidadeDispatch.js");
      res.json(await listAdminMensalidadeTenants(deps.supabaseAdmin));
    } catch (e: any) {
      console.error("[admin-console/mensalidades/tenants]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao listar terreiros") });
    }
  });

  app.get("/api/admin-console/mensalidades/preview", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { previewAdminMensalidadeDispatch } = await import("./lib/adminMensalidadeDispatch.js");
      res.json(await previewAdminMensalidadeDispatch(deps.supabaseAdmin, String(req.query.tenantId || "")));
    } catch (e: any) {
      const status = Number(e?.status) || 500;
      console.error("[admin-console/mensalidades/preview]", e);
      res.status(status).json({ error: safeErrorMessage(e, "Erro ao preparar cobrança") });
    }
  });

  app.post("/api/admin-console/mensalidades/send", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const { sendAdminMensalidadeDispatch } = await import("./lib/adminMensalidadeDispatch.js");
      const result = await sendAdminMensalidadeDispatch(deps.supabaseAdmin, {
        tenantId: String(body.tenantId || ""),
        confirmation: String(body.confirmation || ""),
      });
      void logEvent(deps.supabaseAdmin, {
        eventType: "mensalidade.manual-dispatch",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "tenant",
        targetId: String(body.tenantId || ""),
        description: `Cobrança manual: ${result.sent} enviadas, ${result.failed} falhas.`,
        metadata: { sent: result.sent, failed: result.failed, skipped: result.skipped },
        req,
      });
      res.json({ success: true, ...result });
    } catch (e: any) {
      const status = Number(e?.status) || 500;
      console.error("[admin-console/mensalidades/send]", e);
      res.status(status).json({ error: safeErrorMessage(e, "Falha ao enviar cobranças") });
    }
  });

  // -------------- Disparo de gira (corrente) --------------------
  app.get("/api/admin-console/gira-dispatch/templates", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { listAdminGiraTemplateOptions } = await import("./lib/adminGiraDispatch.js");
      const { isMetaCloudDirectConfigured } = await import("./lib/metaCloudSend.js");
      res.json({
        templates: listAdminGiraTemplateOptions(),
        metaConfigured: isMetaCloudDirectConfigured(),
        defaultTemplate: listAdminGiraTemplateOptions().find((t) => t.isDefault)?.name || null,
      });
    } catch (e: any) {
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao listar templates de gira") });
    }
  });

  app.get("/api/admin-console/gira-dispatch/tenants", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { listAdminGiraTenants } = await import("./lib/adminGiraDispatch.js");
      const out = await listAdminGiraTenants(deps.supabaseAdmin, {
        q: String(req.query.q || ""),
        limit: Number(req.query.limit || 80),
      });
      res.json(out);
    } catch (e: any) {
      console.error("[admin-console/gira-dispatch/tenants]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao listar terreiros") });
    }
  });

  app.get("/api/admin-console/gira-dispatch/events", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const tenantId = String(req.query.tenantId || "").trim();
    if (!tenantId) return res.status(400).json({ error: "Informe tenantId." });
    try {
      const { listAdminGiraEvents } = await import("./lib/adminGiraDispatch.js");
      const events = await listAdminGiraEvents(deps.supabaseAdmin, tenantId, {
        includePast: String(req.query.includePast || "") === "1",
        limit: Number(req.query.limit || 40),
      });
      res.json({ events });
    } catch (e: any) {
      console.error("[admin-console/gira-dispatch/events]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao listar eventos") });
    }
  });

  app.post("/api/admin-console/gira-dispatch/send", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const { startAdminGiraDispatchJob } = await import("./lib/adminGiraDispatch.js");
      const job = await startAdminGiraDispatchJob(deps.supabaseAdmin, {
        tenantId: String(body.tenantId || ""),
        eventId: String(body.eventId || ""),
        templateName: body.templateName != null ? String(body.templateName) : null,
      });
      void logEvent(deps.supabaseAdmin, {
        eventType: "gira-dispatch.admin",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "tenant",
        targetId: String(body.tenantId || ""),
        description: `Disparo gira iniciado (job ${job.id})`,
        metadata: { jobId: job.id, templateName: job.templateName, eventId: body.eventId },
        req,
      });
      res.json({ success: true, async: true, job });
    } catch (e: any) {
      const status = Number(e?.status) || Number(e?.statusCode) || 500;
      console.error("[admin-console/gira-dispatch/send]", e);
      res.status(status).json({ error: safeErrorMessage(e, "Falha ao disparar aviso de gira") });
    }
  });

  app.get("/api/admin-console/gira-dispatch/jobs/:jobId", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { getAdminGiraDispatchJob } = await import("./lib/adminGiraDispatch.js");
      const job = getAdminGiraDispatchJob(String(req.params.jobId || ""));
      if (!job) return res.status(404).json({ error: "Job não encontrado." });
      res.json({ job });
    } catch (e: any) {
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao consultar job") });
    }
  });

  app.post("/api/admin-console/gira-dispatch/jobs/:jobId/cancel", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { cancelAdminGiraDispatchJob } = await import("./lib/adminGiraDispatch.js");
      const { success, job } = cancelAdminGiraDispatchJob(String(req.params.jobId || ""));
      if (!job) return res.status(404).json({ error: "Job não encontrado ou expirado." });
      void logEvent(deps.supabaseAdmin, {
        eventType: "gira-dispatch.cancel",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "job",
        targetId: job.id,
        description: `Disparo de gira cancelado pelo operador (job ${job.id})`,
        metadata: { jobId: job.id, sent: job.sent, eligible: job.eligible },
        req,
      });
      res.json({ success, job });
    } catch (e: any) {
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao cancelar disparo") });
    }
  });

  app.get("/api/admin-console/gira-dispatch/active-job", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { getActiveAdminGiraDispatchJob } = await import("./lib/adminGiraDispatch.js");
      const tenantId = req.query.tenantId ? String(req.query.tenantId) : undefined;
      const job = getActiveAdminGiraDispatchJob(tenantId);
      res.json({ job });
    } catch (e: any) {
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao consultar job ativo") });
    }
  });

  app.get("/api/admin-console/gira-dispatch/dispatch-log", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { listAdminGiraDispatchLog } = await import("./lib/adminGiraDispatch.js");
      const rows = await listAdminGiraDispatchLog(deps.supabaseAdmin, {
        tenantId: String(req.query.tenantId || ""),
        limit: Number(req.query.limit || 40),
      });
      res.json({ rows });
    } catch (e: any) {
      console.error("[admin-console/gira-dispatch/dispatch-log]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao listar histórico de gira") });
    }
  });

  app.post("/api/admin-console/gira-dispatch/retry", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const { retryAdminGiraDispatch } = await import("./lib/adminGiraDispatch.js");
      const result = await retryAdminGiraDispatch(deps.supabaseAdmin, {
        tenantId: String(body.tenantId || ""),
        eventId: String(body.eventId || ""),
        filhoId: String(body.filhoId || ""),
        templateName: body.templateName != null ? String(body.templateName) : null,
      });
      void logEvent(deps.supabaseAdmin, {
        eventType: "gira-dispatch.retry",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "tenant",
        targetId: String(body.tenantId || ""),
        description: `Reenvio gira filho=${body.filhoId} status=${result.status}`,
        metadata: {
          eventId: body.eventId,
          filhoId: body.filhoId,
          templateName: result.templateName,
          sent: result.sent,
          errors: result.errors,
        },
        req,
      });
      res.json({ success: true, ...result });
    } catch (e: any) {
      const status = Number(e?.status) || Number(e?.statusCode) || 500;
      console.error("[admin-console/gira-dispatch/retry]", e);
      res.status(status).json({ error: safeErrorMessage(e, "Falha ao reenviar aviso de gira") });
    }
  });

  // -------------- Caixa de entrada Meta Cloud (número oficial) --------------------
  app.get("/api/admin-console/whatsapp-inbox/conversations", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const statusRaw = String(req.query.status || "open").toLowerCase();
      const status =
        statusRaw === "all" || statusRaw === "archived" || statusRaw === "open"
          ? (statusRaw as "all" | "archived" | "open")
          : "open";
      const conversations = await listAdminInboxConversations(deps.supabaseAdmin, { status, limit: 80 });
      res.json({ conversations });
    } catch (e: any) {
      if (isMissingOrUnknownTable(e, "admin_whatsapp_conversations")) {
        return res.json({ conversations: [], warning: "Tabela de inbox ainda não criada. Rode a migration." });
      }
      console.error("[admin-console/whatsapp-inbox/conversations]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao listar conversas") });
    }
  });

  app.get("/api/admin-console/whatsapp-inbox/conversations/:id/messages", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "").trim();
    if (!id) return res.status(400).json({ error: "id inválido" });
    try {
      const messages = await listAdminInboxMessages(deps.supabaseAdmin, id, { limit: 200 });
      await markAdminInboxRead(deps.supabaseAdmin, id);
      res.json({ messages });
    } catch (e: any) {
      if (isMissingOrUnknownTable(e, "admin_whatsapp_messages")) {
        return res.json({ messages: [] });
      }
      console.error("[admin-console/whatsapp-inbox/messages]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao carregar mensagens") });
    }
  });

  app.post("/api/admin-console/whatsapp-inbox/conversations/:id/reply", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "").trim();
    const text = String((req.body || {}).text || "").trim();
    if (!id) return res.status(400).json({ error: "id inválido" });
    if (!text) return res.status(400).json({ error: "Informe o texto da resposta." });
    try {
      const out = await replyAdminInboxMessage(deps.supabaseAdmin, id, text);
      void logEvent(deps.supabaseAdmin, {
        eventType: "whatsapp.inbox-reply",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "whatsapp-inbox",
        targetId: id,
        description: `Admin respondeu conversa WhatsApp (${text.slice(0, 80)}).`,
        metadata: { conversationId: id, messageId: out.messageId || null },
        req,
      });
      res.json({ success: true, ...out });
    } catch (e: any) {
      console.error("[admin-console/whatsapp-inbox/reply]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao responder") });
    }
  });

  app.post("/api/admin-console/whatsapp-inbox/conversations/:id/read", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "").trim();
    if (!id) return res.status(400).json({ error: "id inválido" });
    try {
      await markAdminInboxRead(deps.supabaseAdmin, id);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao marcar como lida") });
    }
  });

  app.post("/api/admin-console/whatsapp-inbox/conversations/:id/archive", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "").trim();
    const archived = (req.body || {}).archived !== false;
    if (!id) return res.status(400).json({ error: "id inválido" });
    try {
      await archiveAdminInboxConversation(deps.supabaseAdmin, id, archived);
      res.json({ ok: true, status: archived ? "archived" : "open" });
    } catch (e: any) {
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao arquivar") });
    }
  });

  // ============================================================================
  // Auditoria do sistema (Fase 1): scan estático completo de uma URL.
  //   - Meta tags / Open Graph / Twitter Card / Schema.org
  //   - Headers de segurança com grading A–F
  //   - SSL/TLS, ALPN/HTTP-2, cadeia de redirects
  //   - robots.txt, sitemap.xml, manifest PWA
  //   - Diagnóstico (lista de issues classificados por nível)
  // Sem dependências externas — só Node nativo + fetch + tls.
  // ============================================================================
  app.post("/api/admin-console/audit/scan", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const targetUrl = String((req.body || {}).url || "").trim();
    if (!targetUrl) {
      return res.status(400).json({ error: "Informe uma URL para auditar." });
    }
    try {
      const result = await scanUrl(targetUrl);
      void logEvent(deps.supabaseAdmin, {
        eventType: "audit.scan",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "audit",
        targetId: result.finalUrl,
        description: `Auditoria executada em ${result.finalUrl} (score segurança ${result.security.grade}).`,
        metadata: {
          status: result.status,
          grade: result.security.grade,
          issues: result.issues.length,
          redirects: result.redirects.length,
          isHttp2: result.http.isHttp2,
        },
        req,
      });
      res.json({ ok: true, result });
    } catch (e: any) {
      console.error("[admin-console/audit/scan]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao auditar URL.") });
    }
  });

  // DNS / WHOIS / SPF / DMARC / DKIM (Fase 2, rapido ~2-4s)
  app.post("/api/admin-console/audit/dns", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const targetUrl = String((req.body || {}).url || "").trim();
    if (!targetUrl) return res.status(400).json({ error: "Informe a URL ou domínio." });
    try {
      const report = await dnsReport(targetUrl);
      void logEvent(deps.supabaseAdmin, {
        eventType: "audit.dns",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "audit",
        targetId: report.domain,
        description: `DNS/WHOIS auditados para ${report.domain}.`,
        metadata: {
          domain: report.domain,
          hasSpf: report.email.spf.found,
          hasDmarc: report.email.dmarc.found,
          dkimSelectors: report.email.dkim.length,
          expiresInDays: report.whois?.daysUntilExpiry ?? null,
        },
        req,
      });
      res.json({ ok: true, report });
    } catch (e: any) {
      console.error("[admin-console/audit/dns]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao consultar DNS/WHOIS.") });
    }
  });

  // Link checker + validacao de hreflang (Fase 3, ~10-30s dependendo da pagina).
  app.post("/api/admin-console/audit/links", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = (req.body || {}) as { url?: string; limit?: number; alternates?: { lang: string; href: string }[] };
    const targetUrl = String(body.url || "").trim();
    const limit = typeof body.limit === "number" ? body.limit : undefined;
    if (!targetUrl) return res.status(400).json({ error: "Informe a URL." });
    try {
      const [links, hreflang] = await Promise.all([
        checkLinks(targetUrl, { limit }),
        Array.isArray(body.alternates) && body.alternates.length > 0
          ? validateHreflang(targetUrl, body.alternates as { lang: string; href: string }[])
          : Promise.resolve(null),
      ]);
      void logEvent(deps.supabaseAdmin, {
        eventType: "audit.links",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "audit",
        targetId: links.source,
        description: `Links auditados (${links.checked}/${links.totalAnchors}) — ${links.summary.broken} quebrados.`,
        metadata: {
          totalAnchors: links.totalAnchors,
          checked: links.checked,
          summary: links.summary,
          hreflangCount: hreflang?.count ?? 0,
          hreflangIssues: hreflang?.issues.length ?? 0,
        },
        req,
      });
      res.json({ ok: true, links, hreflang });
    } catch (e: any) {
      console.error("[admin-console/audit/links]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao verificar links.") });
    }
  });

  // PageSpeed Insights (Fase 2, demorado ~10-30s).
  // Aceita ?strategy=desktop. Por padrão roda mobile.
  app.post("/api/admin-console/audit/psi", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const targetUrl = String((req.body || {}).url || "").trim();
    const strategy = String((req.body || {}).strategy || "mobile").toLowerCase() === "desktop" ? "desktop" : "mobile";
    if (!targetUrl) return res.status(400).json({ error: "Informe a URL." });
    try {
      const result = await runPsi(targetUrl, strategy);
      void logEvent(deps.supabaseAdmin, {
        eventType: "audit.psi",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "audit",
        targetId: result.finalUrl,
        description: `PageSpeed (${strategy}) para ${result.finalUrl}: perf=${result.scores.performance ?? "n/d"}.`,
        metadata: { strategy, scores: result.scores, fieldOverall: result.fieldData.overall },
        req,
      });
      res.json({ ok: true, result });
    } catch (e: any) {
      console.error("[admin-console/audit/psi]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha no PageSpeed Insights.") });
    }
  });

  // -------------------- Audit Monitor (Fase 4) --------------------
  // GET  /audit/targets                  - lista todos os alvos
  // POST /audit/targets                  - cria alvo
  // PATCH /audit/targets/:id             - atualiza alvo
  // DELETE /audit/targets/:id            - remove alvo
  // POST /audit/targets/:id/run          - executa agora
  // GET  /audit/targets/:id/history?n=50 - historico de runs do alvo
  // POST /audit/targets/:id/test-webhook - dispara webhook de teste

  app.get("/api/admin-console/audit/targets", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { data, error } = await deps.supabaseAdmin
        .from("audit_targets")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) {
        if (isMissingOrUnknownTable(error, "audit_targets")) {
          return res.json({ ok: true, targets: [], notice: "Tabela audit_targets ausente — aplique a migracao 20260514100000_audit_targets_runs.sql." });
        }
        throw error;
      }
      res.json({ ok: true, targets: data || [] });
    } catch (e: any) {
      console.error("[admin-console/audit/targets:list]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao listar alvos.") });
    }
  });

  app.post("/api/admin-console/audit/targets", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = (req.body || {}) as Partial<AuditTargetRow> & { url?: string };
    const url = String(body.url || "").trim();
    if (!url || !/^https?:\/\//i.test(url)) return res.status(400).json({ error: "URL inválida." });
    try {
      const { data, error } = await deps.supabaseAdmin
        .from("audit_targets")
        .insert({
          url,
          label: body.label ?? null,
          enabled: body.enabled ?? true,
          run_dns: body.run_dns ?? true,
          run_psi: body.run_psi ?? false,
          alert_webhook: body.alert_webhook ?? null,
          alert_threshold: body.alert_threshold ?? 60,
          alert_grade: body.alert_grade ?? null,
          schedule: body.schedule ?? "hourly",
          created_by: ctx.user.id,
        })
        .select("*")
        .single();
      if (error) throw error;
      void logEvent(deps.supabaseAdmin, {
        eventType: "audit.target.created",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "audit_target",
        targetId: data.id,
        description: `Alvo de auditoria criado: ${data.label || data.url}`,
        metadata: { url: data.url, schedule: data.schedule, run_psi: data.run_psi },
        req,
      });
      res.json({ ok: true, target: data });
    } catch (e: any) {
      console.error("[admin-console/audit/targets:create]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao criar alvo.") });
    }
  });

  app.patch("/api/admin-console/audit/targets/:id", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "");
    const body = (req.body || {}) as Partial<AuditTargetRow>;
    const patch: Record<string, unknown> = {};
    const allow = ["url", "label", "enabled", "run_dns", "run_psi", "alert_webhook", "alert_threshold", "alert_grade", "schedule"];
    for (const k of allow) {
      if (k in body) patch[k] = (body as any)[k];
    }
    try {
      const { data, error } = await deps.supabaseAdmin
        .from("audit_targets")
        .update(patch)
        .eq("id", id)
        .select("*")
        .single();
      if (error) throw error;
      void logEvent(deps.supabaseAdmin, {
        eventType: "audit.target.updated",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "audit_target",
        targetId: id,
        description: `Alvo de auditoria atualizado.`,
        metadata: { patch },
        req,
      });
      res.json({ ok: true, target: data });
    } catch (e: any) {
      console.error("[admin-console/audit/targets:update]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao atualizar alvo.") });
    }
  });

  app.delete("/api/admin-console/audit/targets/:id", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "");
    try {
      const { error } = await deps.supabaseAdmin.from("audit_targets").delete().eq("id", id);
      if (error) throw error;
      void logEvent(deps.supabaseAdmin, {
        eventType: "audit.target.deleted",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "audit_target",
        targetId: id,
        description: `Alvo de auditoria removido.`,
        req,
      });
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[admin-console/audit/targets:delete]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao remover alvo.") });
    }
  });

  app.post("/api/admin-console/audit/targets/:id/run", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "");
    try {
      const { data: target, error } = await deps.supabaseAdmin
        .from("audit_targets")
        .select("*")
        .eq("id", id)
        .single();
      if (error || !target) return res.status(404).json({ error: "Alvo não encontrado." });
      const out = await runFullAudit(deps.supabaseAdmin, {
        url: target.url,
        source: "manual",
        runBy: ctx.user.id,
        target: target as AuditTargetRow,
      });
      void logEvent(deps.supabaseAdmin, {
        eventType: "audit.target.run",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "audit_target",
        targetId: id,
        description: `Auditoria executada (score ${out.scoreTotal}/${out.scoreGrade}).`,
        metadata: { scoreTotal: out.scoreTotal, deltaTotal: out.deltaTotal, alerted: out.alerted },
        req,
      });
      res.json({ ok: out.ok, run: out });
    } catch (e: any) {
      console.error("[admin-console/audit/targets:run]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha na execução.") });
    }
  });

  app.get("/api/admin-console/audit/targets/:id/history", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "");
    const limit = Math.max(1, Math.min(200, Number(req.query.n) || 50));
    try {
      const { data, error } = await deps.supabaseAdmin
        .from("audit_runs")
        .select("id, created_at, source, status, score_total, score_grade, delta_total, http_status, issues_count, performance_score, ran_psi, ran_dns, alerted, error")
        .eq("target_id", id)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) {
        if (isMissingOrUnknownTable(error, "audit_runs")) {
          return res.json({ ok: true, runs: [], notice: "Tabela audit_runs ausente — aplique a migracao." });
        }
        throw error;
      }
      res.json({ ok: true, runs: data || [] });
    } catch (e: any) {
      console.error("[admin-console/audit/targets:history]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao listar histórico.") });
    }
  });

  app.get("/api/admin-console/audit/runs/:id", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "");
    try {
      const { data, error } = await deps.supabaseAdmin
        .from("audit_runs")
        .select("*")
        .eq("id", id)
        .single();
      if (error || !data) return res.status(404).json({ error: "Run não encontrada." });
      res.json({ ok: true, run: data });
    } catch (e: any) {
      console.error("[admin-console/audit/runs:get]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha ao buscar run.") });
    }
  });

  app.post("/api/admin-console/audit/targets/:id/test-webhook", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "");
    try {
      const { data: target } = await deps.supabaseAdmin.from("audit_targets").select("*").eq("id", id).single();
      if (!target?.alert_webhook) return res.status(400).json({ error: "Alvo sem webhook configurado." });
      const r = await sendAuditWebhook(target.alert_webhook, {
        url: target.url,
        label: target.label,
        total: target.last_score ?? 50,
        grade: target.last_grade ?? "C",
        threshold: target.alert_threshold,
        reason: "Teste manual disparado pelo painel.",
      });
      res.json({ ok: r.ok, status: r.status, error: r.error });
    } catch (e: any) {
      console.error("[admin-console/audit/targets:test-webhook]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Falha no webhook.") });
    }
  });

  app.get("/api/admin-console/activity", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      res.json(await handleAdminActivity(deps.supabaseAdmin));
    } catch (e: any) {
      console.error("[admin-console/activity]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro interno") });
    }
  });

  // -------------- Ações rápidas (overview) ------------------------------------
  app.post("/api/admin-console/quick-actions/global-notice", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const result = await publishGlobalNotice(deps.supabaseAdmin, {
        titulo: String(body.titulo || ""),
        conteudo: String(body.conteudo || ""),
        categoria: typeof body.categoria === "string" ? body.categoria : undefined,
        sendPush: body.sendPush === true,
      });
      void logEvent(deps.supabaseAdmin, {
        eventType: "quick-action.global-notice",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "global",
        description: `Comunicado global publicado em ${result.noticesCreated}/${result.tenantsTotal} terreiros.`,
        metadata: result,
        req,
      });
      res.json({ success: true, ...result });
    } catch (e: any) {
      console.error("[admin-console/quick-actions/global-notice]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao publicar comunicado") });
    }
  });

  app.post("/api/admin-console/quick-actions/broadcast-push", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const result = await broadcastPlatformPush(deps.supabaseAdmin, {
        title: String(body.title || ""),
        body: String(body.body || ""),
        url: typeof body.url === "string" ? body.url : undefined,
      });
      void logEvent(deps.supabaseAdmin, {
        eventType: "quick-action.broadcast-push",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "global",
        description: `Push enviado para ${result.sent}/${result.targets} inscrições.`,
        metadata: result,
        req,
      });
      res.json({ success: true, ...result });
    } catch (e: any) {
      console.error("[admin-console/quick-actions/broadcast-push]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao enviar notificações") });
    }
  });

  app.post("/api/admin-console/quick-actions/broadcast-whatsapp", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const result = await broadcastWhatsAppToLeaders(deps.supabaseAdmin, String(body.message || ""));
      void logEvent(deps.supabaseAdmin, {
        eventType: "quick-action.broadcast-whatsapp",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "global",
        description: `WhatsApp: ${result.sent} enviados, ${result.skipped} sem número, ${result.failed} falhas.`,
        metadata: result,
        req,
      });
      res.json({ success: true, ...result });
    } catch (e: any) {
      console.error("[admin-console/quick-actions/broadcast-whatsapp]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao enviar WhatsApp") });
    }
  });

  app.get("/api/admin-console/quick-actions/financial-report", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const report = await buildFinancialReport(deps.supabaseAdmin);
      void logEvent(deps.supabaseAdmin, {
        eventType: "quick-action.financial-report",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "global",
        description: `Relatório financeiro gerado (${report.summary.lancamentos} lançamentos).`,
        metadata: report.summary,
        req,
      });
      res.json({ success: true, ...report });
    } catch (e: any) {
      console.error("[admin-console/quick-actions/financial-report]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao gerar relatório") });
    }
  });

  app.get("/api/admin-console/founder-applications", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { listFounderApplications, getFounderApplicationStats } = await import("./lib/founderProgramAdmin.js");
      const status = typeof req.query.status === "string" ? req.query.status : "";
      const limit = typeof req.query.limit === "string" ? req.query.limit : "200";
      const [list, stats] = await Promise.all([
        listFounderApplications(deps.supabaseAdmin, { status, limit: Number(limit) }),
        getFounderApplicationStats(deps.supabaseAdmin),
      ]);
      res.json({ success: true, stats, ...list });
    } catch (e: any) {
      console.error("[admin-console/founder-applications]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao listar inscrições") });
    }
  });

  app.get("/api/admin-console/supabase-metrics", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const refresh = String(req.query.refresh || "") === "1";
      const { fetchSupabaseMetricsSnapshot } = await import("./lib/supabaseMetrics.js");
      const snapshot = await fetchSupabaseMetricsSnapshot({ bypassCache: refresh });
      res.json({ success: true, ...snapshot });
    } catch (e: any) {
      console.error("[admin-console/supabase-metrics]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao obter métricas Supabase") });
    }
  });

  app.get("/api/admin-console/whatsapp-dispatch-stats", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const periodRaw = String(req.query.period || "daily").trim().toLowerCase();
    const period = periodRaw === "monthly" ? "monthly" : "daily";
    try {
      const { fetchWhatsAppDispatchStats } = await import("./lib/adminWhatsAppDispatchStats.js");
      const stats = await fetchWhatsAppDispatchStats(deps.supabaseAdmin, period);
      res.setHeader("Cache-Control", "private, no-store");
      res.json(stats);
    } catch (e: any) {
      console.error("[admin-console/whatsapp-dispatch-stats]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao carregar disparos WhatsApp") });
    }
  });

  app.patch("/api/admin-console/founder-applications/:id", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "").trim();
    const body = req.body || {};
    const statusRaw = body.status != null ? String(body.status).trim().toLowerCase() : "";
    const leaderIdRaw =
      body.leader_id === null || body.leader_id === ""
        ? body.leader_id === null
          ? null
          : undefined
        : String(body.leader_id || "").trim() || undefined;
    const depoimentoTextoRaw =
      body.depoimento_texto === null
        ? null
        : body.depoimento_texto !== undefined
          ? String(body.depoimento_texto)
          : undefined;
    const depoimentoPublicadoRaw =
      body.depoimento_publicado !== undefined ? Boolean(body.depoimento_publicado) : undefined;
    if (!id) return res.status(400).json({ error: "id obrigatório" });
    try {
      const { updateFounderApplication, FOUNDER_STATUSES } = await import("./lib/founderProgramAdmin.js");
      const patch: {
        status?: (typeof FOUNDER_STATUSES)[number];
        leader_id?: string | null;
        depoimento_texto?: string | null;
        depoimento_publicado?: boolean;
      } = {};
      if (statusRaw) {
        if (!(FOUNDER_STATUSES as readonly string[]).includes(statusRaw)) {
          return res.status(400).json({ error: "Status inválido." });
        }
        patch.status = statusRaw as (typeof FOUNDER_STATUSES)[number];
      }
      if (leaderIdRaw !== undefined) patch.leader_id = leaderIdRaw;
      if (depoimentoTextoRaw !== undefined) patch.depoimento_texto = depoimentoTextoRaw;
      if (depoimentoPublicadoRaw !== undefined) patch.depoimento_publicado = depoimentoPublicadoRaw;
      if (Object.keys(patch).length === 0) {
        return res.status(400).json({ error: "Informe campos para actualizar." });
      }
      const row = await updateFounderApplication(deps.supabaseAdmin, id, patch);
      void logEvent(deps.supabaseAdmin, {
        eventType: "founder-application.updated",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "founder_application",
        targetId: id,
        description: `Inscrição «${row.nome_casa}» actualizada`,
        metadata: { ...patch, nome_casa: row.nome_casa, leader_id: row.leader_id },
        req,
      });
      res.json({ success: true, row });
    } catch (e: any) {
      console.error("[admin-console/founder-applications/patch]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao actualizar inscrição") });
    }
  });

  app.post("/api/admin-console/founder-applications/:id/link-existing", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const id = String(req.params.id || "").trim();
    if (!id) return res.status(400).json({ error: "id obrigatório" });
    try {
      const { linkFounderApplicationToExistingLeader } = await import("./lib/founderProgramAdmin.js");
      const row = await linkFounderApplicationToExistingLeader(deps.supabaseAdmin, id);
      void logEvent(deps.supabaseAdmin, {
        eventType: "founder-application.linked",
        userId: ctx.user.id,
        userEmail: ctx.user.email,
        targetType: "founder_application",
        targetId: id,
        tenantId: row.linked_tenant_id || row.leader_id || undefined,
        description: `Inscrição «${row.nome_casa}» vinculada ao terreiro ${row.leader_id}`,
        metadata: { leader_id: row.leader_id, linked_nome_terreiro: row.linked_nome_terreiro },
        req,
      });
      res.json({ success: true, row });
    } catch (e: any) {
      console.error("[admin-console/founder-applications/link-existing]", e);
      const msg = safeErrorMessage(e, "Erro ao vincular terreiro");
      const code = msg.includes("Nenhum terreiro") ? 404 : 500;
      res.status(code).json({ error: msg });
    }
  });

  app.get("/api/admin-console/sms/balance", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    try {
      const { getComteleBalance, isComteleConfigured } = await import("./lib/comteleSms.js");
      const result = await getComteleBalance();
      res.json({ configured: isComteleConfigured(), ...result });
    } catch (e: any) {
      console.error("[admin-console/sms/balance]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao consultar saldo SMS") });
    }
  });

  app.post("/api/admin-console/sms/test", async (req, res) => {
    const ctx = await requireConsoleAdmin(deps, req, res);
    if (!ctx) return;
    const body = req.body || {};
    const phone = String(body.phone || body.telefone || "").trim();
    const message = String(body.message || body.mensagem || "Teste de SMS AxéCloud via Comtele").trim();
    if (!phone) {
      res.status(400).json({ error: "Informe o telefone para o teste de SMS" });
      return;
    }
    try {
      const { sendComteleSms } = await import("./lib/comteleSms.js");
      const result = await sendComteleSms({ phone, message, tag: "admin_test" });
      res.json(result);
    } catch (e: any) {
      console.error("[admin-console/sms/test]", e);
      res.status(500).json({ error: safeErrorMessage(e, "Erro ao enviar SMS de teste") });
    }
  });
}
