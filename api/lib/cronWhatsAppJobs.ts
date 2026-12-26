import {runConfiguredMonthlyReminders} from './monthlyReminderCadence.js';
import { withoutReceiptReviews } from './receiptReviewReminders.js';
import type { SupabaseClient } from "@supabase/supabase-js";
import { differenceInCalendarDays, format, parseISO, startOfDay } from "date-fns";
import { ptBR } from "date-fns/locale";
import { getOfficialWhatsAppStatus } from "../../src/services/evolution.service.js";
import {
  buildWhatsAppMessage,
  enrichEventCalendarVariables,
  logAndSendWhatsApp,
  resolveTerreiroWhatsAppContext,
  assertFilhoBelongsToTerreiro,
} from "./whatsappSendCore.js";
import { resolveLeaderId } from "./tenantAccess.js";
import {
  assertFanoutCooldown,
  capAndShuffleRecipients,
} from "./whatsappSendGuards.js";
import { normalizeBrWhatsAppMsisdn } from "../../src/lib/whatsappPhone.js";
import { filterActiveTenantIds, loadActiveTenantScopeIds } from "./activeTenantScope.js";
import {GIRA_DELIVERY_DUPLICATE} from './giraDeliveryDedup.js';
import {nightModeState} from '../../lib/nightMode.js';

function envInt(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : fallback;
}

const FANOUT_MAX_RECIPIENTS = envInt("WA_FANOUT_MAX_RECIPIENTS", 30);
const BR_TZ = "America/Sao_Paulo";
const MENSALIDADE_SKIP_TENANT_IDS = new Set(
  String(process.env.WA_MENSALIDADE_SKIP_TENANT_IDS || "")
    .split(/[,\s]+/)
    .map((id) => id.trim())
    .filter(Boolean)
);

function isMensalidadeNotifEnabled(metadata: unknown): boolean {
  const meta = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>) : {};
  const prefs =
    meta.preferences && typeof meta.preferences === "object"
      ? (meta.preferences as Record<string, unknown>)
      : {};
  return prefs.notifFinanceiro !== false && prefs.enviosAtivos !== false;
}

type WaCfgRow = { tenant_id?: string; templates?: unknown; metadata?: unknown };

async function loadWhatsAppConfigsByTenant(sb: SupabaseClient): Promise<Map<string, WaCfgRow>> {
  const map = new Map<string, WaCfgRow>();
  const { data } = await sb.from("whatsapp_config").select("tenant_id, templates, metadata");
  for (const row of data || []) {
    const tid = String((row as WaCfgRow).tenant_id || "");
    if (tid) map.set(tid, row as WaCfgRow);
  }
  return map;
}

async function listMensalidadeTenantIds(sb: SupabaseClient, cfgMap: Map<string, WaCfgRow>): Promise<string[]> {
  const ids = new Set<string>(cfgMap.keys());
  const { data: pixRows } = await sb.from("configuracoes_pix").select("terreiro_id");
  for (const row of pixRows || []) {
    const tid = String((row as { terreiro_id?: string }).terreiro_id || "");
    if (tid) ids.add(tid);
  }
  const { data: finRows } = await sb
    .from("financeiro")
    .select("tenant_id, lider_id")
    .eq("categoria", "Mensalidade");
  for (const row of finRows || []) {
    const tid = String((row as { tenant_id?: string }).tenant_id || (row as { lider_id?: string }).lider_id || "");
    if (tid) ids.add(tid);
  }
  return filterActiveTenantIds(sb, ids);
}

async function resolveCronTerreiroContext(sb: SupabaseClient, tenantId: string) {
  const leaderId = await resolveLeaderId(sb, tenantId);
  return resolveTerreiroWhatsAppContext(sb, leaderId, tenantId);
}

/** Data civil no fuso de SP (o container costuma estar em UTC). */
function brazilTodayParts(now = new Date()): { y: number; m0: number; day: number; ymd: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BR_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = Number(parts.find((p) => p.type === "year")?.value || "1970");
  const m = Number(parts.find((p) => p.type === "month")?.value || "01");
  const day = Number(parts.find((p) => p.type === "day")?.value || "01");
  return { y, m0: m - 1, day, ymd: `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}` };
}

export function shouldRunAutomaticMensalidadeNotification(now = new Date()): boolean {
  return brazilTodayParts(now).day === 1;
}

function clampDayNumber(year: number, month0: number, day: number): number {
  const last = new Date(year, month0 + 1, 0).getDate();
  return Math.min(Math.max(day, 1), last);
}

function formatBrl(value: number): string {
  if (!(value > 0)) return "—";
  return value.toFixed(2).replace(".", ",");
}

function rowMatchesFilho(row: { filho_id?: string | null; descricao?: string | null }, fid: string): boolean {
  const rowFilho = String(row.filho_id || "").trim();
  if (rowFilho && rowFilho === fid) return true;
  return String(row.descricao || "").includes(`ID:${fid}`);
}

function rowIsUnpaidMensalidade(row: { status?: string | null; descricao?: string | null }): boolean {
  const stRow = String(row.status || "").toLowerCase();
  if (stRow) return ["pendente", "pending", "atrasado", "overdue"].includes(stRow);
  return String(row.descricao || "").toLowerCase().includes("vencimento");
}

async function whatsappLogExistsToday(
  sb: SupabaseClient,
  tenantId: string,
  tipo: string,
  dedupeKey: string,
  todayYmd?: string,
  filhoId?: string,
): Promise<boolean> {
  const ymd = todayYmd || brazilTodayParts().ymd;
  let query = sb
    .from("whatsapp_logs")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("tipo", tipo)
    .gte("created_at", `${ymd}T00:00:00-03:00`);
  query = filhoId ? query.eq("filho_id", filhoId) : query.ilike("mensagem", `%${dedupeKey}%`);
  const { count } = await query;
  return (count || 0) > 0;
}

async function isOfficialChannelReady(): Promise<boolean> {
  const st = await getOfficialWhatsAppStatus();
  return st.status === "CONNECTED";
}

async function runMensalidadeReminders(
  sb: SupabaseClient,
  options: { forceDisponivel?: boolean } = {},
): Promise<{ sent: number; skipped: number; errors: number }> {
  let sent = 0;
  let skipped = 0;
  let errors = 0;

  const { y, m0, ymd: todayYmd } = brazilTodayParts();
  // O aviso inicial de disponibilidade acontece no
  // dia 1 e apenas informa que a mensalidade do mês está disponível.
  // forceDisponivel serve somente para repetir com segurança o lote do próprio
  // dia 1 caso a primeira execução tenha falhado.
  if (!shouldRunAutomaticMensalidadeNotification()) {
    console.log(`[CRON WA] mensalidade: sem disparo automático fora do dia 1 (${todayYmd})`);
    return { sent: 0, skipped: 0, errors: 0 };
  }

  if (!nightModeState().active && !(await isOfficialChannelReady())) {
    console.warn("[CRON WA] mensalidade: canal oficial offline — nenhum disparo");
    return { sent: 0, skipped: 0, errors: 0 };
  }

  const mesAno = `${String(m0 + 1).padStart(2, "0")}/${y}`;
  const mesExtenso = format(new Date(y, m0, 15), "MMMM 'de' yyyy", { locale: ptBR });
  void options.forceDisponivel;

  const cfgMap = await loadWhatsAppConfigsByTenant(sb);
  const tenantIds = await listMensalidadeTenantIds(sb, cfgMap);
  for (const tenantId of tenantIds) {
    const cfg = cfgMap.get(tenantId) || {};
    if (MENSALIDADE_SKIP_TENANT_IDS.has(tenantId) || !isMensalidadeNotifEnabled(cfg.metadata)) {
      skipped++;
      continue;
    }

    try {
      const ctx = await resolveCronTerreiroContext(sb, tenantId);

      let dia = 10;
      let valor = 0;
      const { data: pix } = await sb
        .from("configuracoes_pix")
        .select("valor_mensalidade, dia_vencimento")
        .or(`terreiro_id.eq.${tenantId}`)
        .maybeSingle();
      if (pix) {
        dia = parseInt(String((pix as { dia_vencimento?: unknown }).dia_vencimento), 10) || 10;
        valor = Number((pix as { valor_mensalidade?: unknown }).valor_mensalidade) || 0;
      }

      const dueDay = clampDayNumber(y, m0, dia);
      const dueYmd = `${y}-${String(m0 + 1).padStart(2, "0")}-${String(dueDay).padStart(2, "0")}`;
      const monthStart = `${y}-${String(m0 + 1).padStart(2, "0")}-01`;
      const lastDay = new Date(y, m0 + 1, 0).getDate();
      const monthEnd = `${y}-${String(m0 + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
      const vencStr = format(parseISO(dueYmd), "dd/MM/yyyy");

      const { data: children } = await sb
        .from("filhos_de_santo")
        .select("id, nome, whatsapp_phone, status, tenant_id, lider_id, mensalidade_isento")
        .or(`tenant_id.eq.${ctx.idTerreiro},lider_id.eq.${ctx.leaderId}`);

      const { data: pendingRows } = await sb
        .from("financeiro")
        .select("id, status, descricao, data, tenant_id, lider_id, filho_id, valor")
        .eq("categoria", "Mensalidade")
        .or(`tenant_id.eq.${tenantId},lider_id.eq.${ctx.leaderId}`)
        .gte("data", monthStart)
        .lte("data", monthEnd);

      const unpaid = await withoutReceiptReviews(sb, (pendingRows || []).filter((row) => rowIsUnpaidMensalidade(row)));
      if (unpaid.length === 0) {
        skipped++;
        continue;
      }

      for (const child of children || []) {
        if (child.mensalidade_isento === true) continue;
        const st = String(child.status || "Ativo").trim().toLowerCase();
        if (st === "inativo" || st === "desligado" || st === "falecido") continue;
        const phone = child.whatsapp_phone;
        if (!phone) continue;

        await assertFilhoBelongsToTerreiro(sb, ctx.leaderId, child);

        const fid = String(child.id);
        const childRows = unpaid.filter((row) => rowMatchesFilho(row, fid));
        if (childRows.length === 0) continue;

        const currentRow = childRows.find((row) => {
          const d = String(row.data || "").slice(0, 10);
          return d >= monthStart && d <= monthEnd;
        });
        if (!currentRow) continue;

        const tipo = "mensalidade_disponivel";
        const valorAtual = Number(currentRow.valor ?? valor);
        const valorEnvio = formatBrl(valorAtual > 0 ? valorAtual : valor);
        const dedupeKey = `disponivel-${fid}-${format(parseISO(dueYmd), "yyyy-MM")}`;
        if (await whatsappLogExistsToday(sb, tenantId, tipo, dedupeKey, todayYmd, fid)) {
          skipped++;
          continue;
        }

        const nomeMembro = String(child.nome || "Filho");
        const variables = {
          nome_filho: nomeMembro,
          nome_terreiro: ctx.nomeTerreiro,
          valor_mensalidade: valorEnvio,
          valor: valorEnvio,
          data_vencimento: vencStr,
          mes_ano: mesExtenso,
          competencia: mesAno,
        };
        const message =
          buildWhatsAppMessage(cfg.templates, tipo, variables) + `\n\n[${dedupeKey}]`;

        let digits = String(phone).replace(/\D/g, "");
        if (!digits.startsWith("55")) digits = `55${digits}`;

        // A WhatsApp settlement can commit after the batch was selected.
        // Check this charge again, within the same house and member, just before sending.
        const {data:latest,error:latestError}=await sb.from('financeiro')
          .select('id,status,descricao,filho_id').eq('id',currentRow.id).eq('categoria','Mensalidade')
          .or(`tenant_id.eq.${tenantId},lider_id.eq.${ctx.leaderId}`).maybeSingle();
        if(latestError)throw latestError;
        if(!latest||!rowIsUnpaidMensalidade(latest)||!rowMatchesFilho(latest,fid)) {skipped++;continue;}
        if(!(await withoutReceiptReviews(sb,[latest])).length){skipped++;continue;}
        await logAndSendWhatsApp(sb, {
          tenantId,
          filhoId: fid,
          tipo,
          phone: digits,
          message,
          nomeMembro,
          nomeTerreiro: ctx.nomeTerreiro,
          idTerreiro: ctx.idTerreiro,
          variables,
        });
        sent++;
      }
    } catch (err) {
      errors++;
      console.error(`[CRON WA] mensalidade tenant=${tenantId}:`, err);
    }
  }

  console.log(`[CRON WA] mensalidade sent=${sent} skipped=${skipped} errors=${errors} today=${todayYmd}`);
  return { sent, skipped, errors };
}


async function runEstoqueAlerts(sb: SupabaseClient): Promise<{ sent: number; skipped: number; errors: number }> {
  // HARD OFF — nao reativar sem aprovacao explicita.
  void sb;
  if (String(process.env.WA_DISABLE_ESTOQUE_ALERTS || "1").trim() === "1") {
    return { sent: 0, skipped: 0, errors: 0 };
  }
  return { sent: 0, skipped: 0, errors: 0 };
}

export async function dispatchTransmissaoAviso(
  sb: SupabaseClient,
  tenantId: string,
  titulo: string,
  conteudo: string,
  nomeTerreiro: string,
  onProgress?: (progress: { total: number; sent: number; errors: number }) => void,
): Promise<{ sent: number; errors: number; skipped: number; status: "sent" | "skipped" | "offline"; externalIds?: string[] }> {
  let sent = 0;
  let errors = 0;
  let skipped = 0;
  const externalIds: string[] = [];
  const immediateFailures: Array<{ nome: string; telefone: string; motivo?: string }> = [];

  try {
    if (!nightModeState().active && !(await isOfficialChannelReady())) {
      return { sent: 0, errors: 0, skipped: 0, status: "offline" };
    }

    await assertFanoutCooldown(sb, tenantId, "transmissao_aviso");

    const ctx = await resolveCronTerreiroContext(sb, tenantId);
    const terreiroNome = nomeTerreiro || ctx.nomeTerreiro;
    const tituloSafe = String(titulo || "").trim();
    const conteudoSafe = String(conteudo || "").trim();
    const excerpt =
      conteudoSafe.length > 400 ? `${conteudoSafe.slice(0, 400).trim()}…` : conteudoSafe;
    const comunicado = [`*${tituloSafe}*`, excerpt].filter(Boolean).join("\n\n");

    const { data: children } = await sb
      .from("filhos_de_santo")
      .select("id, nome, whatsapp_phone, status, tenant_id, lider_id, mensalidade_isento")
      .or(`tenant_id.eq.${ctx.idTerreiro},lider_id.eq.${ctx.leaderId}`);

    const eligible = (children || []).filter((child) => {
      const st = String(child.status || "Ativo").trim().toLowerCase();
      if (st === "inativo" || st === "desligado" || st === "falecido") return false;
      return Boolean(child.whatsapp_phone);
    });

    const batch = capAndShuffleRecipients(eligible, FANOUT_MAX_RECIPIENTS);
    skipped = Math.max(0, eligible.length - batch.length);
    onProgress?.({ total: batch.length, sent, errors });

    for (let batchIndex = 0; batchIndex < batch.length; batchIndex++) {
      const child = batch[batchIndex];
      let digits = String(child.whatsapp_phone || "").replace(/\D/g, "");
      if (digits && !digits.startsWith("55")) digits = `55${digits}`;
      try {
        await assertFilhoBelongsToTerreiro(sb, ctx.leaderId, child);

        const nomeMembro = String(child.nome || "Filho");
        const { externalId } = await logAndSendWhatsApp(sb, {
          tenantId,
          filhoId: child.id,
          tipo: "transmissao_aviso",
          phone: digits,
          message: comunicado,
          nomeMembro,
          nomeTerreiro: terreiroNome,
          idTerreiro: ctx.idTerreiro,
          zelador: ctx.zelador,
          variables: {
            nome_filho: nomeMembro,
            nome_terreiro: terreiroNome,
            titulo_aviso: tituloSafe,
            conteudo_aviso: excerpt,
            comunicado,
            zelador: ctx.zelador || "",
            nome_zelador: ctx.zelador || "",
          },
        });
        if (externalId) externalIds.push(externalId);
        sent++;
      } catch (err) {
        errors++;
        immediateFailures.push({
          nome: String(child.nome || "Membro"),
          telefone: digits,
          motivo: (err as any)?.message || "Erro no envio",
        });
        console.error(`[TRANSMISSAO AVISO] filho=${child.id}:`, err);
        const code = (err as { code?: string })?.code || "";
        if (code.startsWith("WA_QUOTA") || code.startsWith("WA_CAMPAIGN") || code.startsWith("WA_SEND_WINDOW")) {
          skipped += Math.max(0, batch.length - batchIndex - 1);
          onProgress?.({ total: batch.length, sent, errors });
          break;
        }
      }
      onProgress?.({ total: batch.length, sent, errors });
    }

    if (sent > 0 || errors > 0) {
      void import("./muralDispatchSummaryWhatsApp.js")
        .then(({ scheduleMuralDispatchSummary }) => {
          scheduleMuralDispatchSummary(sb, {
            tenantId,
            leaderId: ctx.leaderId,
            zeladorNome: ctx.zelador,
            tituloAviso: tituloSafe,
            externalIds,
            apiErrors: errors,
            eligible: eligible.length,
            immediateFailures,
          });
        })
        .catch((e) => console.warn("[MURAL WA] falha ao agendar resumo:", e));
    }
  } catch (err) {
    console.error("[TRANSMISSAO AVISO] dispatch:", err);
    errors++;
  }

  const status: "sent" | "skipped" | "offline" =
    sent > 0 ? "sent" : errors > 0 ? "skipped" : "skipped";
  return { sent, errors, skipped, status, externalIds };
}

/** @deprecated Use dispatchTransmissaoAviso */
export async function dispatchMuralWhatsApp(
  sb: SupabaseClient,
  tenantId: string,
  titulo: string,
  nomeTerreiro: string
): Promise<{ sent: number; errors: number; skipped: number }> {
  const out = await dispatchTransmissaoAviso(sb, tenantId, titulo, titulo, nomeTerreiro);
  return { sent: out.sent, errors: out.errors, skipped: out.skipped };
}

function formatEventDateBr(isoDate: string): string {
  const raw = String(isoDate || "").trim();
  if (!raw) return "";
  try {
    const ymd = raw.slice(0, 10);
    return format(parseISO(`${ymd}T12:00:00`), "dd/MM/yyyy");
  } catch {
    return raw;
  }
}

/** Aviso de nova gira/evento para filhos da corrente (template aviso_gira_axecloud). */
export type GiraWhatsAppDispatchResult = {
  sent: number;
  errors: number;
  eligible: number;
  status: "sent" | "partial" | "no_recipients" | "channel_offline" | "disabled" | "failed" | "cancelled" | "already_sent" | "queued";
  queued?:number;
  skippedDuplicates?: number;
  externalIds?: string[];
};

export type DispatchGiraWhatsAppOptions = {
  /** Incluído na mensagem para dedupe diário via whatsapp_logs (cron de lembretes). */
  messageSuffix?: string;
  /** Cron de lembretes: vários eventos no mesmo tenant no mesmo dia. */
  bypassFanoutCooldown?: boolean;
  /** Envia resumo atrasado ao zelador após o fan-out (criação manual / reenvio). */
  notifyZeladorSummary?: boolean;
  /** Força um template Meta específico (painel admin). */
  metaTemplateName?: string | null;
  /** Restringe o fan-out a estes filhos (ex.: reenvio de falha). */
  onlyFilhoIds?: string[];
  /** Progresso por destinatário (painel admin). */
  onProgress?: (p: { sent: number; errors: number; eligible: number; index: number }) => void;
  dispatchKey?: string;
  shouldCancel?: () => boolean;
};

export async function dispatchGiraWhatsApp(
  sb: SupabaseClient,
  tenantId: string,
  event: {
    id?: string;
    titulo: string;
    data: string;
    hora: string;
    banner_url?: string | null;
  },
  options?: DispatchGiraWhatsAppOptions
): Promise<GiraWhatsAppDispatchResult> {
  let sent = 0;
  let skippedDuplicates = 0;
  let queued = 0;
  let errors = 0;
  let eligible = 0;
  const externalIds: string[] = [];
  let ctx: Awaited<ReturnType<typeof resolveCronTerreiroContext>> | null = null;
  let dataEvento = "";
  let horaEvento = "";
  try {
    if (!nightModeState().active && !(await isOfficialChannelReady())) {
      return { sent: 0, errors: 0, eligible: 0, status: "channel_offline", externalIds };
    }

    if (!options?.bypassFanoutCooldown) {
      await assertFanoutCooldown(sb, tenantId, "aviso_gira");
    }

    const { data: cfg } = await sb
      .from("whatsapp_config")
      .select("metadata")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    const meta = (cfg?.metadata && typeof cfg.metadata === "object" ? cfg.metadata : {}) as Record<
      string,
      unknown
    >;
    const prefs = (meta.preferences && typeof meta.preferences === "object"
      ? meta.preferences
      : {}) as Record<string, boolean>;
    if (prefs.notifGiras === false || prefs.enviosAtivos === false) {
      return { sent: 0, errors: 0, eligible: 0, status: "disabled", externalIds };
    }

    ctx = await resolveCronTerreiroContext(sb, tenantId);
    dataEvento = formatEventDateBr(event.data);
    horaEvento = String(event.hora || "").trim();
    const eventYmd = String(event.data || "").trim().slice(0, 10);
    const { resolveQuandoGiraLabel } = await import("./whatsappMetaCloud.js");
    const quandoGira = resolveQuandoGiraLabel(eventYmd);

    let baseVariables: Record<string, string | number> = {
      event_id: event.id || "",
      nome_evento: event.titulo,
      data_evento: dataEvento,
      data_evento_ymd: eventYmd,
      hora_evento: horaEvento,
      quando_gira: quandoGira,
      nome_terreiro: ctx.nomeTerreiro,
    };
    const bannerUrl = String(event.banner_url || "").trim();
    if (bannerUrl) baseVariables.banner_url = bannerUrl;
    if (event.id) {
      baseVariables = await enrichEventCalendarVariables(sb, ctx.leaderId, baseVariables);
    }

    const { data: children } = await sb
      .from("filhos_de_santo")
      .select("id, nome, whatsapp_phone, status, tenant_id, lider_id, mensalidade_isento")
      .or(`tenant_id.eq.${ctx.idTerreiro},lider_id.eq.${ctx.leaderId}`);

    const onlyIds = new Set(
      (options?.onlyFilhoIds || []).map((id) => String(id || "").trim()).filter(Boolean)
    );

    const eligibleChildren = (children || []).filter((child) => {
      if (onlyIds.size && !onlyIds.has(String(child.id))) return false;
      const st = String(child.status || "Ativo").trim().toLowerCase();
      if (st === "inativo" || st === "desligado" || st === "falecido") return false;
      return Boolean(child.whatsapp_phone);
    });

    const batch = onlyIds.size
      ? eligibleChildren
      : capAndShuffleRecipients(eligibleChildren, FANOUT_MAX_RECIPIENTS);
    eligible = batch.length;

    for (let batchIndex = 0; batchIndex < batch.length; batchIndex++) {
      if (options?.shouldCancel?.()) {
        console.warn(`[GIRA WA] Disparo interrompido por cancelamento no índice ${batchIndex}. Enviados: ${sent}, Falhas: ${errors}`);
        break;
      }
      const child = batch[batchIndex];

      try {
        await assertFilhoBelongsToTerreiro(sb, ctx.leaderId, child);

        let digits: string;
        try {
          digits = normalizeBrWhatsAppMsisdn(String(child.whatsapp_phone || ""));
        } catch (phoneErr) {
          throw new Error(
            phoneErr instanceof Error
              ? phoneErr.message
              : "Telefone WhatsApp inválido no cadastro do filho"
          );
        }

        const nomeMembro = String(child.nome || "Filho");
        const suffix = String(options?.messageSuffix || "").trim();
        const baseMsg = `Gira: ${event.titulo} — ${dataEvento} ${horaEvento} (${quandoGira})`;
        const eventMarker = event.id ? ` [event_id:${event.id}]` : "";
        const fullAuditMsg = suffix ? `${baseMsg} [${suffix}]${eventMarker}` : `${baseMsg}${eventMarker}`;

        if (event.id) {
          try {
            const { data: existingPart } = await sb
              .from("evento_participantes")
              .select("id")
              .eq("event_id", event.id)
              .eq("filho_id", child.id)
              .maybeSingle();

            if (!existingPart) {
              const { randomBytes } = await import("crypto");
              await sb.from("evento_participantes").insert({
                event_id: event.id,
                filho_id: child.id,
                tenant_id: tenantId,
                status: "pendente",
                checkin_token: randomBytes(24).toString("base64url"),
              });
            }
          } catch (partErr) {
            console.warn(`[GIRA WA] erro ao registrar participante pendente filho=${child.id}:`, partErr);
          }
        }

        const out = await logAndSendWhatsApp(sb, {
          tenantId,
          filhoId: String(child.id),
          tipo: "aviso_gira",
          phone: digits,
          message: fullAuditMsg,
          nomeMembro,
          nomeTerreiro: ctx.nomeTerreiro,
          idTerreiro: ctx.idTerreiro,
          variables: {
            ...baseVariables,
            nome_membro: nomeMembro,
            ...(options?.dispatchKey ? { __dispatchKey: `${options.dispatchKey}:${child.id}` } : {}),
          },
          metaTemplateName: options?.metaTemplateName || null,
        });
        if (out.queued) queued++;
        else if (out.messageId) {
          externalIds.push(out.messageId);
          sent++;
        } else {
          errors++;
        }
      } catch (err) {
        if((err as any)?.code===GIRA_DELIVERY_DUPLICATE){
          skippedDuplicates++;
          options?.onProgress?.({sent,errors,eligible,index:batchIndex+1});
          continue;
        }
        errors++;
        console.error(`[GIRA WA] filho=${child.id}:`, err);
        const code = (err as { code?: string })?.code || "";
        if (code.startsWith("WA_QUOTA") || code.startsWith("WA_CAMPAIGN") || code.startsWith("WA_SEND_WINDOW")) {
          options?.onProgress?.({ sent, errors, eligible, index: batchIndex + 1 });
      if (options?.shouldCancel?.()) {
        console.warn(`[GIRA WA] Disparo cancelado após envio ${batchIndex + 1}/${eligible}. Interrompendo.`);
        break;
      }
          break;
        }
      }
      options?.onProgress?.({ sent, errors, eligible, index: batchIndex + 1 });
    }
  } catch (err) {
    console.error("[GIRA WA] dispatch:", err);
    errors++;
  }

  let status: GiraWhatsAppDispatchResult["status"];
  if (options?.shouldCancel?.()) status = "cancelled";
  else if (errors > 0 && sent === 0 && queued === 0) status = "failed";
  else if (errors > 0 || (sent > 0 && queued > 0)) status = "partial";
  else if (sent > 0) status = "sent";
  else if (queued > 0) status = "queued";
  else if (skippedDuplicates > 0) status = "already_sent";
  else if (eligible === 0) status = "no_recipients";
  else status = "no_recipients";

  if (sent === 0 && errors === 0) {
    console.warn(
      `[GIRA WA] tenant=${tenantId} evento="${event.titulo}" — nenhum envio (${status}, eligible=${eligible})`
    );
  } else {
    console.log(
      `[GIRA WA] tenant=${tenantId} evento="${event.titulo}" sent=${sent} errors=${errors} eligible=${eligible}`
    );
  }

  if (options?.notifyZeladorSummary && ctx && (sent>0 || errors>0)) {
    const eventoRotulo = `${String(event.titulo || "Gira/Evento").trim()} — ${dataEvento} ${horaEvento}`
      .replace(/\s+/g, " ")
      .trim();
    void import("./giraDispatchSummaryWhatsApp.js")
      .then(({ scheduleGiraDispatchSummary }) =>
        scheduleGiraDispatchSummary(sb, {
          tenantId,
          leaderId: ctx!.leaderId,
          zeladorNome: ctx!.zelador,
          eventoRotulo,
          externalIds,
          apiErrors: errors,
          eligible,
          dispatchStatus: status,
        })
      )
      .catch((err: unknown) => {
        console.error(
          "[GIRA WA] agendar resumo zelador:",
          err instanceof Error ? err.message : err
        );
      });
  }

  return { sent, errors, eligible, status, externalIds, skippedDuplicates,queued };
}

function parseEventStartMsBrt(ymd: string, hora?: unknown): number | null {
  const match = String(hora || "").trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hh = String(Math.min(23, Math.max(0, Number(match[1])))).padStart(2, "0");
  const mm = String(Math.min(59, Math.max(0, Number(match[2])))).padStart(2, "0");
  const ms = new Date(`${ymd}T${hh}:${mm}:00-03:00`).getTime();
  return Number.isFinite(ms) ? ms : null;
}

const inFlightGiraReminders = new Set<string>();

function escapeIlikePattern(val: string): string {
  return val.replace(/[%_\\]/g, (m) => "\\" + m);
}

async function giraReminderAlreadySentToday(
  sb: SupabaseClient,
  tenantId: string,
  eventId: string,
  titulo: string,
  eventYmd: string,
  todayStr: string,
  dedupeKey: string
): Promise<boolean> {
  if (inFlightGiraReminders.has(dedupeKey)) return true;
  if (await whatsappLogExistsToday(sb, tenantId, "aviso_gira", dedupeKey, todayStr)) {
    return true;
  }
  const cleanTitulo = String(titulo || "").trim();
  const dataBr = formatEventDateBr(eventYmd);
  if (cleanTitulo && dataBr) {
    const { count, error } = await sb
      .from("whatsapp_logs")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .eq("tipo", "aviso_gira")
      .gte("created_at", `${todayStr}T00:00:00-03:00`)
      .ilike("mensagem", `%${escapeIlikePattern(cleanTitulo)}%`)
      .ilike("mensagem", `%${escapeIlikePattern(dataBr)}%`);
    if (error) {
      console.error(`[GIRA REMINDER] dedupe check error event=${eventId}:`, error.message);
      return true;
    }
    if ((count || 0) > 0) return true;

    const { count: summaryCount, error: summaryErr } = await sb
      .from("whatsapp_logs")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .eq("tipo", "resumo_disparo_gira")
      .gte("created_at", `${todayStr}T00:00:00-03:00`)
      .ilike("mensagem", `%${escapeIlikePattern(cleanTitulo)}%`);
    if (summaryErr) {
      console.error(`[GIRA REMINDER] summary dedupe check error event=${eventId}:`, summaryErr.message);
      return true;
    }
    if ((summaryCount || 0) > 0) return true;
  }
  return false;
}

export async function runGiraReminders(
  sb: SupabaseClient,
  options: { onlySameDay?: boolean } = {}
): Promise<{ sent: number; skipped: number; errors: number; events: number }> {
  let sent = 0;
  let skipped = 0;
  let errors = 0;
  let eventsProcessed = 0;

  if (!nightModeState().active && !(await isOfficialChannelReady())) {
    return { sent: 0, skipped: 0, errors: 0, events: 0 };
  }

  const { shouldSendGiraReminderToday } = await import("./giraReminderSchedule.js");
  const { ymd: todayStr } = brazilTodayParts();
  const today = startOfDay(parseISO(`${todayStr}T12:00:00`));
  const activeTenantIds = await loadActiveTenantScopeIds(sb);

  const { data: rows, error } = await sb
    .from("calendario_axe")
    .select(
      "id, titulo, data, hora, banner_url, tenant_id, lider_id, wa_reminder_interval_days, wa_reminder_count, wa_reminder_mode, wa_reminder_window_kind, wa_reminder_window_start_days, wa_reminder_window_end_days, wa_reminder_window_start_date, wa_reminder_window_end_date, created_at"
    )
    .gte("data", todayStr)
    .not("wa_reminder_interval_days", "is", null)
    .order("data", { ascending: true })
    .limit(200);

  if (error) {
    console.error("[GIRA REMINDER] query:", error.message);
    return { sent: 0, skipped: 0, errors: 1, events: 0 };
  }

  for (const row of rows || []) {
    const mode = String((row as { wa_reminder_mode?: string | null }).wa_reminder_mode || "").trim();
    const interval = Math.floor(Number(row.wa_reminder_interval_days));
    const count = Math.floor(Number((row as { wa_reminder_count?: number | null }).wa_reminder_count));
    const isQuantidade = mode === "quantidade";
    if (isQuantidade) {
      if (!Number.isFinite(count) || count < 1) {
        skipped++;
        continue;
      }
    } else if (!Number.isFinite(interval) || interval < 1 || interval > 7) {
      skipped++;
      continue;
    }

    const dataRaw = String(row.data || "").trim();
    if (!dataRaw) {
      skipped++;
      continue;
    }

    let eventDay: Date;
    try {
      const ymd = dataRaw.slice(0, 10);
      eventDay = startOfDay(parseISO(`${ymd}T12:00:00`));
    } catch {
      skipped++;
      continue;
    }

    const eventYmd = format(eventDay, "yyyy-MM-dd");
    const daysUntil = differenceInCalendarDays(eventDay, today);
    if (daysUntil < 0) {
      skipped++;
      continue;
    }
    if (options.onlySameDay && daysUntil !== 0) {
      skipped++;
      continue;
    }
    if (daysUntil === 0) {
      const startMs = parseEventStartMsBrt(eventYmd, row.hora);
      if (startMs !== null) {
        const diffMs = startMs - Date.now();
        if (diffMs <= 0) {
          skipped++;
          continue;
        }
        if (diffMs > 4 * 60 * 60 * 1000) {
          skipped++;
          continue;
        }
      }
    }

    const shouldSend = shouldSendGiraReminderToday({
      todayYmd: todayStr,
      eventYmd,
      daysUntil,
      config: {
        intervalDays: interval,
        count: Number.isFinite(count) ? count : null,
        mode: (row as { wa_reminder_mode?: string | null }).wa_reminder_mode as
          | "antes"
          | "recorrente"
          | "quantidade"
          | null,
        windowKind: (row as { wa_reminder_window_kind?: string | null }).wa_reminder_window_kind as
          | "relativa"
          | "absoluta"
          | null,
        windowStartDays: (row as { wa_reminder_window_start_days?: number | null }).wa_reminder_window_start_days,
        windowEndDays: (row as { wa_reminder_window_end_days?: number | null }).wa_reminder_window_end_days,
        windowStartDate: (row as { wa_reminder_window_start_date?: string | null }).wa_reminder_window_start_date,
        windowEndDate: (row as { wa_reminder_window_end_date?: string | null }).wa_reminder_window_end_date,
      },
    });
    if (!shouldSend) {
      skipped++;
      continue;
    }

    const createdRaw = String(row.created_at || "").trim();
    if (createdRaw) {
      try {
        const createdDay = format(
          parseISO(createdRaw.length > 10 ? createdRaw : `${createdRaw}T12:00:00`),
          "yyyy-MM-dd"
        );
        if (createdDay === todayStr) {
          skipped++;
          continue;
        }
      } catch {
        /* ignore parse — still allow reminder */
      }
    }

    const tenantId = String(row.tenant_id || row.lider_id || "").trim();
    const eventId = String(row.id || "").trim();
    if (!tenantId || !eventId || !activeTenantIds.has(tenantId)) {
      skipped++;
      continue;
    }

    const dedupeKey = `gira-lembrete-${eventId}-${todayStr}`;
    const eventTitulo = String(row.titulo || "Gira");
    if (
      await giraReminderAlreadySentToday(
        sb,
        tenantId,
        eventId,
        eventTitulo,
        eventYmd,
        todayStr,
        dedupeKey
      )
    ) {
      skipped++;
      continue;
    }

    eventsProcessed++;
    inFlightGiraReminders.add(dedupeKey);
    try {
      const result = await dispatchGiraWhatsApp(
        sb,
        tenantId,
        {
          id: eventId,
          titulo: String(row.titulo || "Gira"),
          data: dataRaw.slice(0, 10),
          hora: String(row.hora || ""),
          banner_url: row.banner_url ?? null,
        },
        { messageSuffix: dedupeKey, dispatchKey: dedupeKey, bypassFanoutCooldown: true, notifyZeladorSummary: true }
      );
      sent += result.sent;
      errors += result.errors;
      if (result.sent === 0 && result.status !== "disabled") {
        skipped++;
      }
    } catch (err) {
      errors++;
      console.error(`[GIRA REMINDER] event=${eventId}:`, err);
    } finally {
      inFlightGiraReminders.delete(dedupeKey);
    }
  }

  console.log(
    `[GIRA REMINDER] events=${eventsProcessed} sent=${sent} skipped=${skipped} errors=${errors}`
  );
  return { sent, skipped, errors, events: eventsProcessed };
}

export async function runMensalidadeCronJobs(
  sb: SupabaseClient,
  options: { forceDisponivel?: boolean } = {},
) {
  // A geração pode ser reconciliada diariamente, mas o envio automático dentro
  // de runMensalidadeReminders é bloqueado fora do dia 1.
  const { syncAllMensalidadePendenciasForCron } = await import("./mensalidadePendenciasCron.js");
  const pendencias = await syncAllMensalidadePendenciasForCron(sb);
  const initial=await runMensalidadeReminders(sb,options);
  const cadence=await runConfiguredMonthlyReminders(sb);
  const mensalidade={sent:initial.sent+cadence.sent,skipped:initial.skipped+cadence.skipped,errors:initial.errors+cadence.errors};
  return { pendencias, mensalidade };
}

export async function runWhatsAppCronJobs(sb: SupabaseClient) {
  const { pendencias, mensalidade } = await runMensalidadeCronJobs(sb);
  // Estoque crítico desligado (WA_DISABLE_ESTOQUE_ALERTS=1 por padrão).
  const estoque = { sent: 0, skipped: 0, errors: 0 };
  void runEstoqueAlerts;
  const gira = await runGiraReminders(sb);
  const { runSubscriptionBillingReminders } = await import("./subscriptionBillingWhatsApp.js");
  const assinatura = await runSubscriptionBillingReminders(sb);
  const { runDirectoryClaimActivationReminders } = await import("./directoryClaimActivation.js");
  const reivindicacoes = await runDirectoryClaimActivationReminders(sb);
  return { pendencias, mensalidade, estoque, gira, assinatura, reivindicacoes };
}
