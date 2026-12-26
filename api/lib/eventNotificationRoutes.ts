import type { Express } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dispatchGiraWhatsApp } from "./cronWhatsAppJobs.js";
import { requireApiUser } from "./routeAuthHelpers.js";
import { safeErrorMessage } from "./safeError.js";
import { calendarEventTenantFilter, calendarManagementContext, userCanModifyCalendarEvent } from "./calendarAccess.js";
import { whatsappBroadcastRateLimit } from "./rateLimit.js";
import { normalizeQueryTenantId } from "./tenantAccess.js";

export function registerEventNotificationRoutes(
  app: Express,
  supabaseAdmin: SupabaseClient,
  dispatch = dispatchGiraWhatsApp,
): void {
  app.post("/api/events/:id/notify-whatsapp", whatsappBroadcastRateLimit, async (req, res) => {
    try {
      const user = await requireApiUser(supabaseAdmin, req, res);
      if (!user) return;

      const access = await userCanModifyCalendarEvent(supabaseAdmin, user, req.params.id, normalizeQueryTenantId(req.query?.tenantId));
      if (access.notFound) return res.status(404).json({ error: "Evento não encontrado." });
      if (!access.allowed || !access.tenantId || !access.scopeIds?.length) {
        return res.status(403).json({ error: "Acesso negado" });
      }
      const context = await calendarManagementContext(supabaseAdmin, user, access.tenantId);
      if ("error" in context) return res.status(context.status).json({ error: context.error });

      const { data: event, error: eventErr } = await supabaseAdmin
        .from("calendario_axe")
        .select("id, titulo, data, hora, banner_url")
        .eq("id", req.params.id)
        .or(calendarEventTenantFilter(access.scopeIds))
        .maybeSingle();
      if (eventErr) throw eventErr;
      if (!event) return res.status(404).json({ error: "Evento não encontrado." });

      const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const title = String(event.titulo || "").trim();
      const { data: recentDispatch } = await supabaseAdmin
        .from("whatsapp_logs")
        .select("id, created_at")
        .eq("tenant_id", access.tenantId)
        .eq("tipo", "aviso_gira")
        .in("status", ["sent", "delivered", "read"])
        .ilike("mensagem", "%" + title + "%")
        .gte("created_at", fifteenMinutesAgo)
        .limit(1)
        .maybeSingle();
      if (recentDispatch) {
        return res.status(409).json({
          error: "O aviso no WhatsApp para esta gira já foi enviado ou está em andamento (últimos 15 minutos).",
          code: "GIRA_DISPATCH_RECENT",
        });
      }

      const whatsapp = await dispatch(supabaseAdmin, access.tenantId, {
        id: String(event.id),
        titulo: String(event.titulo || ""),
        data: String(event.data || ""),
        hora: String(event.hora || ""),
        banner_url: event.banner_url || null,
      }, { notifyZeladorSummary: true, bypassFanoutCooldown: true });

      if(whatsapp.status==='already_sent')return res.status(409).json({success:false,code:'GIRA_DISPATCH_DUPLICATE',
        error:'Os avisos desta gira já foram enviados ou estão em processamento hoje. O envio duplicado foi bloqueado.',whatsapp});
      res.json({ success: true, whatsapp });
    } catch (error: unknown) {
      console.error("[SERVER] Error notify-whatsapp:", error);
      res.status(500).json({ error: safeErrorMessage(error, "Erro ao enviar aviso no WhatsApp") });
    }
  });
}
