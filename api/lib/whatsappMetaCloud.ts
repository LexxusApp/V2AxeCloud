/** Templates Meta Cloud API (WhatsApp Business) — payloads Evolution v2. */
import type {
  MetaTemplateComponent,
  MetaTemplateTextParam,
} from "../../src/services/evolution.service.js";

export type { MetaTemplateComponent };

const DEFAULT_LANGUAGE = "pt_BR";
/** Fallback genérico: Olá, {{1}}! … sistema {{2}} … */
const DEFAULT_TEMPLATE = "aviso_geral_axecloud";
/** Convidados (RSVP): corpo 5 vars + 2 botões URL dinâmicos */
const CONVITE_EVENTO_TEMPLATE = "convite_evento_axecloud";
/** Membros / corrente: aviso humanizado de gira (Utilidade aprovado na Meta sem saturação) */
const AVISO_GIRA_TEMPLATE = "aviso_gira_lembrete_util_axecloud";
/** Lembrete humanizado de gira para membros da corrente (com ou sem botões) */
const AVISO_GIRA_LEMBRETE_MEMBRO_TEMPLATE = "aviso_gira_lembrete_util_axecloud";
/** Mural de avisos: novo comunicado publicado pelo zelador */
const MURAL_AVISO_TEMPLATE = "mural_aviso_axecloud";
/** Lembrete automático/manual de mensalidade pendente (cron semanal; fallback Meta) */
const FINANCEIRO_TEMPLATE = "financeiro_axecloud";
/** Aviso no dia 1: mensalidade do mês já disponível para pagamento */
const MENSALIDADE_DISPONIVEL_TEMPLATE = "mensalidade_disponivel_axecloud";
/** Aviso no dia do vencimento — só usado se WA_META_TEMPLATE_MENSALIDADE_VENCE_HOJE estiver no .env */
const MENSALIDADE_VENCE_HOJE_TEMPLATE = "mensalidade_vence_hoje_axecloud";
/** Cobrança manual no painel financeiro */
const COBRANCA_MENSALIDADE_TEMPLATE = "cobranca_mensalidade_axecloud";
/** Cobrança de consumo na cantina / lojinha */
const COBRANCA_CANTINA_TEMPLATE = "cobranca_cantina_axecloud";
const COBRANCA_LOJINHA_TEMPLATE = "cobranca_lojinha_axecloud";
/** Aviso pós-vencimento: mensalidade vencida com lembrete de regularização */
const MENSALIDADE_VENCIDA_TEMPLATE = "mensalidade_vencida_axecloud";
/** Confirmação após pagamento registrado */
const MENSALIDADE_CONFIRMADA_TEMPLATE = "mensalidade_confirmada_axecloud";
/** Alerta de estoque crítico para o zelador */
const ESTOQUE_CRITICO_TEMPLATE = "estoque_critico_axecloud";
/** Alerta interno: novo terreiro cadastrado (ops) */
export const OPS_NOVO_CADASTRO_TEMPLATE = "novo_cadastro_terreiro_ops_axecloud";
/** Resumo atrasado de disparo de gira/evento para o zelador */
export const RESUMO_DISPARO_GIRA_TEMPLATE = "resumo_disparo_gira_axecloud";
/** Transmissão / mural — aviso curto (2 vars); texto completo vai em mensagem livre na sequência */
const AVISO_PORTAL_TEMPLATE = "aviso_portal_axecloud";
/** Legado — corpo inclui texto do comunicado (3 vars; difícil aprovação na Meta) */
const COMUNICADO_TERREIRO_TEMPLATE = "comunicado_terreiro_axecloud";
/** Legado — corpo só {{1}} (rejeitado pela Meta: variável no início/fim) */
const MENSAGEM_LIVRE_TERREIRO_TEMPLATE = "mensagem_livre_terreiro_axecloud";
/** Conta criada — legado: registro + botão portal `/entrar?modo=filho` */
const CONTA_ATIVA_TEMPLATE = "conta_ativa_axecloud";
/**
 * Acesso do membro (preferido): registro + botão guia `/instrucoes/membro`.
 * APPROVED Utility — melhor que conta_ativa (portal) e que guia_membro_portal (sem registro).
 */
const ACESSO_MEMBRO_GUIA_TEMPLATE = "acesso_membro_guia_axecloud";
const CONTA_MEMBRO_CADASTRO_TEMPLATE = "conta_membro_cadastro_axc";
const CONTA_MEMBRO_PORTAL_TEMPLATE = "conta_membro_portal_axc";
/** Boas-vindas zelador (cadastro de terreiro) — sem promessa de contato manual */
const BOAS_VINDAS_ZELADOR_TEMPLATE = "boas_vindas_zelador_conta_axecloud";
/** Legado: 3 vars (zelador, terreiro, e-mail) */
const BOAS_VINDAS_ZELADOR_LEGACY_TEMPLATE = "boas_vindas_zelador_axecloud";
/** Alias histórico `guia_membro` → mesmo template de acesso com registro + guia */
const GUIA_MEMBRO_TEMPLATE = ACESSO_MEMBRO_GUIA_TEMPLATE;
/** Acesso de visitante (portaria / presença) — evitar "senha" no nome (Meta rejeita como auth). */
const SENHA_EVENTO_VISITANTE_TEMPLATE = "acesso_evento_visitante_axecloud";
const DEFAULT_EVENT_BANNER_URL = "https://axecloud.com.br/og-image.png";

function normalizeTipo(tipo: string): string {
  return String(tipo || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_");
}

export function resolveMetaTemplateLanguage(): string {
  return String(process.env.WA_META_TEMPLATE_LANGUAGE || DEFAULT_LANGUAGE).trim() || DEFAULT_LANGUAGE;
}

/** Payload do template de aprovação de reivindicação, com botão URL dinâmico. */
export function buildReivindicacaoAprovadaComponents(
  nome: string,
  terreiro: string,
  claimId: string,
): MetaTemplateComponent[] {
  const text = (value: string, max: number): MetaTemplateTextParam => ({
    type: "text",
    text: String(value || "").trim().slice(0, max) || "-",
  });
  return [
    {
      type: "body",
      parameters: [text(nome || "Zelador", 60), text(terreiro || "Terreiro", 80)],
    },
    {
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [text(claimId, 80)],
    },
  ];
}

/** Corpo do template Utility de renovação da assinatura do zelador. */
export function buildCobrancaAssinaturaComponents(
  nome: string,
  terreiro: string,
  vencimento: string,
  valor: string,
): MetaTemplateComponent[] {
  const text = (value: string, max: number): MetaTemplateTextParam => ({
    type: "text",
    text: String(value || "").trim().slice(0, max) || "-",
  });
  return [{
    type: "body",
    parameters: [
      text(nome || "Zelador", 60),
      text(terreiro || "Terreiro", 80),
      text(vencimento, 80),
      text(valor, 30),
    ],
  }];
}

/** Corpo do template com Pix Copia e Cola dinâmico para renovação da assinatura. */
export function buildCobrancaAssinaturaPixComponents(
  nome: string,
  terreiro: string,
  vencimento: string,
  valor: string,
  pixCopiaECola: string,
): MetaTemplateComponent[] {
  const text = (value: string, max: number): MetaTemplateTextParam => ({
    type: "text",
    text: String(value || "").trim().slice(0, max) || "-",
  });
  return [{
    type: "body",
    parameters: [
      text(nome || "Zelador", 60),
      text(terreiro || "Terreiro", 80),
      text(vencimento, 80),
      text(valor, 30),
      text(pixCopiaECola, 1024),
    ],
  }];
}

/** Nome do template aprovado na Meta para o tipo de notificação. */
export function resolveMetaTemplateName(tipo: string): string {
  const normalized = String(tipo || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_");

  if(normalized==='aniversario')return String(process.env.WA_META_TEMPLATE_ANIVERSARIO||'axecloud_aniversario_membro_v1');
  if(normalized==='aniversario_resumo')return String(process.env.WA_META_TEMPLATE_ANIVERSARIO_RESUMO||'axecloud_aniversarios_zelador_v1');
  if (normalized === "convite_evento") {
    return (
      String(process.env.WA_META_TEMPLATE_CONVITE_EVENTO || "").trim() || CONVITE_EVENTO_TEMPLATE
    );
  }
  if (normalized === "aviso_gira") {
    // Lembretes da corrente usam somente o modelo Utility autorizado.
    return AVISO_GIRA_TEMPLATE;
  }
  if (normalized === "transmissao_aviso" || normalized === "mural_aviso") {
    return (
      String(process.env.WA_META_TEMPLATE_TRANSMISSAO_AVISO || "").trim() ||
      String(
        process.env.WA_META_TEMPLATE_BROADCAST ||
          process.env.WA_META_TEMPLATE_MURAL_AVISO ||
          process.env.WA_META_TEMPLATE_MENSAGEM_LIVRE ||
          ""
      ).trim() ||
      AVISO_PORTAL_TEMPLATE
    );
  }
  if (normalized === "mural_aviso_legacy") {
    return String(process.env.WA_META_TEMPLATE_MURAL_AVISO || "").trim() || MURAL_AVISO_TEMPLATE;
  }
  if (normalized === "dados_acesso") {
    return (
      String(process.env.WA_META_TEMPLATE_DADOS_ACESSO || "").trim() ||
      CONTA_MEMBRO_CADASTRO_TEMPLATE
    );
  }
  if (normalized === "boas_vindas_zelador") {
    const fromEnv = String(process.env.WA_META_TEMPLATE_BOAS_VINDAS_ZELADOR || "").trim();
    if (
      fromEnv &&
      fromEnv !== "boas_vindas_zelador_v2_axecloud" &&
      fromEnv !== "boas_vindas_zelador_axecloud"
    ) {
      return fromEnv;
    }
    return BOAS_VINDAS_ZELADOR_TEMPLATE;
  }
  if (normalized === "guia_membro") {
    return (
      String(process.env.WA_META_TEMPLATE_GUIA_MEMBRO || "").trim() || GUIA_MEMBRO_TEMPLATE
    );
  }
  if (normalized === "financeiro" || normalized === "mensalidade_pendente") {
    return (
      String(process.env.WA_META_TEMPLATE_MENSALIDADE_PENDENTE || "").trim() ||
      String(process.env.WA_META_TEMPLATE_FINANCEIRO || "").trim() ||
      FINANCEIRO_TEMPLATE
    );
  }
  if (normalized === "mensalidade_disponivel") {
    return (
      String(process.env.WA_META_TEMPLATE_MENSALIDADE_DISPONIVEL || "").trim() ||
      MENSALIDADE_DISPONIVEL_TEMPLATE
    );
  }
  if (normalized === "mensalidade_vence_hoje") {
    return (
      String(process.env.WA_META_TEMPLATE_MENSALIDADE_VENCE_HOJE || "").trim() ||
      String(process.env.WA_META_TEMPLATE_FINANCEIRO || "").trim() ||
      FINANCEIRO_TEMPLATE
    );
  }
  if (normalized === "cobranca_mensalidade") {
    return (
      String(process.env.WA_META_TEMPLATE_COBRANCA_MENSALIDADE || "").trim() ||
      COBRANCA_MENSALIDADE_TEMPLATE
    );
  }
  if (normalized === "cobranca_cantina") {
    return (
      String(process.env.WA_META_TEMPLATE_COBRANCA_CANTINA || "").trim() ||
      COBRANCA_CANTINA_TEMPLATE
    );
  }
  if (normalized === "cobranca_lojinha") {
    return (
      String(process.env.WA_META_TEMPLATE_COBRANCA_LOJINHA || "").trim() ||
      COBRANCA_LOJINHA_TEMPLATE
    );
  }
  if (normalized === "mensalidade_vencida") {
    return (
      String(process.env.WA_META_TEMPLATE_MENSALIDADE_VENCIDA || "").trim() ||
      MENSALIDADE_VENCIDA_TEMPLATE
    );
  }
  if (normalized === "mensalidade_confirmada") {
    return (
      String(process.env.WA_META_TEMPLATE_MENSALIDADE_CONFIRMADA || "").trim() ||
      MENSALIDADE_CONFIRMADA_TEMPLATE
    );
  }
  if (normalized === "estoque_critico") {
    return (
      String(process.env.WA_META_TEMPLATE_ESTOQUE_CRITICO || "").trim() || ESTOQUE_CRITICO_TEMPLATE
    );
  }
  if (normalized === "pedido_reza_novo_zelador") {
    return (
      String(process.env.WA_META_TEMPLATE_PEDIDO_REZA_NOVO_ZELADOR || "").trim() ||
      "pedido_reza_novo_zelador_axecloud"
    );
  }
  if (normalized === "pedido_reza_aceito_fiel") {
    return (
      String(process.env.WA_META_TEMPLATE_PEDIDO_REZA_ACEITO_FIEL || "").trim() ||
      "pedido_reza_aceito_fiel_axecloud"
    );
  }
  if (normalized === "senha_evento_visitante") {
    return (
      String(process.env.WA_META_TEMPLATE_SENHA_EVENTO_VISITANTE || "").trim() ||
      SENHA_EVENTO_VISITANTE_TEMPLATE
    );
  }
  if (
    normalized === "forgot_password" ||
    normalized === "recuperar_senha" ||
    normalized === "otp" ||
    normalized === "codigo_verificacao"
  ) {
    return resolveForgotPasswordTemplateName();
  }
  if (normalized === "broadcast" || normalized === "teste") {
    return (
      String(process.env.WA_META_TEMPLATE_BROADCAST || process.env.WA_META_TEMPLATE_TESTE || "")
        .trim() ||
      String(process.env.WA_META_TEMPLATE_MENSAGEM_LIVRE || "").trim() ||
      AVISO_PORTAL_TEMPLATE
    );
  }

  const key = normalized.toUpperCase();
  const perTipo = String(process.env[`WA_META_TEMPLATE_${key}`] || "").trim();
  if (perTipo) return perTipo;
  return String(process.env.WA_META_TEMPLATE_DEFAULT || DEFAULT_TEMPLATE).trim() || DEFAULT_TEMPLATE;
}

export function isConviteEventoTemplate(tipo: string): boolean {
  return resolveMetaTemplateName(tipo) === CONVITE_EVENTO_TEMPLATE;
}

export function isAvisoGiraTemplate(tipo: string): boolean {
  // Aceita variantes (ex.: aviso_gira_util_axecloud, aviso_gira_lembrete_membro_axecloud).
  const name = resolveMetaTemplateName(tipo);
  return name.startsWith("aviso_gira");
}

export function isAvisoGiraLembreteMembroTemplate(
  tipo = "aviso_gira",
  templateNameOverride?: string | null
): boolean {
  const name = String(templateNameOverride || "").trim() || resolveMetaTemplateName(tipo);
  return (
    name === AVISO_GIRA_LEMBRETE_MEMBRO_TEMPLATE ||
    name.includes("lembrete_membro") ||
    name.includes("lembrete_botoes") ||
    name.includes("lembrete_util")
  );
}

/** "hoje" | "amanha" | "no dia DD/MM/AAAA" — para o template humanizado. */
export function resolveQuandoGiraLabel(eventYmdRaw: string, now = new Date()): string {
  const eventYmd = String(eventYmdRaw || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eventYmd)) return "em breve";

  const br = new Date(now.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  const y = br.getFullYear();
  const m = br.getMonth() + 1;
  const d = br.getDate();
  const todayYmd = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  const tomorrow = new Date(br);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const ty = tomorrow.getFullYear();
  const tm = tomorrow.getMonth() + 1;
  const td = tomorrow.getDate();
  const tomorrowYmd = `${ty}-${String(tm).padStart(2, "0")}-${String(td).padStart(2, "0")}`;

  if (eventYmd === todayYmd) return "hoje";
  if (eventYmd === tomorrowYmd) return "amanha";

  const [ey, em, ed] = eventYmd.split("-");
  return `no dia ${ed}/${em}/${ey}`;
}

export function isMuralAvisoTemplate(tipo: string): boolean {
  return resolveMetaTemplateName(tipo) === MURAL_AVISO_TEMPLATE;
}

export function isDadosAcessoTemplate(tipo: string): boolean {
  return String(tipo || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_") === "dados_acesso";
}

export function isCredentialsAccessTemplate(tipo: string): boolean {
  return isDadosAcessoTemplate(tipo);
}

export function isContaAtivaTemplate(tipo: string): boolean {
  const name = resolveMetaTemplateName(tipo);
  return name === CONTA_ATIVA_TEMPLATE || name === ACESSO_MEMBRO_GUIA_TEMPLATE;
}

/**
 * Cadastro / Enviar acesso: uma única mensagem Meta
 * (`acesso_membro_guia_axecloud` — registro + botão do guia). Sem follow-up de senha.
 */
export function usesCredentialsTwoStepFlow(tipo: string): boolean {
  void tipo;
  return false;
}

const META_BROADCAST_TEMPLATE_TIPOS = new Set([
  "transmissao_aviso",
  "mural_aviso",
  "broadcast",
  "teste",
]);

export function isAvisoPortalTemplate(tipo: string): boolean {
  // Aceita variantes (ex.: aviso_portal_util_axecloud em categoria Utility).
  return resolveMetaTemplateName(tipo).startsWith("aviso_portal");
}

/** Mural/transmissão: só o template Meta (sem 2ª mensagem em texto livre).
 * A 2ª mensagem exigiria janela de 24h aberta pelo destinatário e quase nunca chega. */
export function usesTransmissaoTwoStepFlow(tipo: string): boolean {
  void tipo;
  return false;
}

export function resolveTransmissaoFollowUpDelayMs(): number {
  const raw = Number(process.env.WA_TRANSMISSAO_FOLLOWUP_DELAY_MS);
  if (Number.isFinite(raw) && raw >= 0) return Math.min(Math.floor(raw), 30_000);
  return resolveCredentialsFollowUpDelayMs();
}

const META_UTILITY_TEMPLATE_TIPOS = new Set([
  "aniversario", "aniversario_resumo",
  "cobranca_mensalidade",
  "cobranca_cantina",
  "cobranca_lojinha",
  "mensalidade_vencida",
  "mensalidade_confirmada",
  "financeiro",
  "mensalidade_pendente",
  "mensalidade_disponivel",
  "mensalidade_vence_hoje",
  "estoque_critico",
  "aviso_gira",
  "convite_evento",
  "pedido_reza_novo_zelador",
  "pedido_reza_aceito_fiel",
  "senha_evento_visitante",
  "forgot_password",
  "recuperar_senha",
  "otp",
  "codigo_verificacao",
  "boas_vindas_zelador",
  "guia_membro",
  "dados_acesso",
]);

/** Tipos enviados como template Meta único (sem texto livre complementar). */
export function usesMetaUtilityTemplateFlow(tipo: string): boolean {
  return META_UTILITY_TEMPLATE_TIPOS.has(normalizeTipo(tipo));
}

/** Mural / transmissão / broadcast — template Meta único (legado comunicado/mensagem_livre). */
export function usesMetaBroadcastTemplateFlow(tipo: string): boolean {
  return META_BROADCAST_TEMPLATE_TIPOS.has(normalizeTipo(tipo));
}

export function resolveCredentialsFollowUpDelayMs(): number {
  const raw = Number(process.env.WA_CREDENTIALS_FOLLOWUP_DELAY_MS);
  if (Number.isFinite(raw) && raw >= 0) return Math.min(Math.floor(raw), 30_000);
  return 4000;
}

/** @deprecated Use formatFilhoMatricula — mantido para compatibilidade interna. */
export function filhoLoginIdShort(uuid: string): string {
  return String(uuid || "")
    .replace(/-/g, "")
    .slice(0, 4)
    .toUpperCase();
}

export { formatFilhoMatricula } from "../../lib/filhoMatricula.js";

export function resolveLoginPublicUrl(): string {
  const base = String(
    process.env.WA_APP_LOGIN_URL || process.env.VITE_APP_URL || "https://axecloud.com.br"
  )
    .trim()
    .replace(/\/$/, "");
  return base.startsWith("http") ? `${base}/entrar` : "https://axecloud.com.br/entrar";
}

/** Login já aberto no modo filho (Registro + 6 dígitos do CPF). */
export function resolveFilhoLoginPublicUrl(): string {
  return `${resolveLoginPublicUrl()}?modo=filho`;
}

function resolveSistemaName(variables?: Record<string, string | number>): string {
  return String(variables?.nome_sistema || process.env.WA_META_SYSTEM_NAME || "AxéCloud").trim();
}

function textParam(value: string, max = 256): { type: "text"; text: string } {
  const text = sanitizeTemplateParam(String(value || "")).slice(0, max);
  return { type: "text", text: text || "-" };
}

/** Meta rejeita espaços extras nas variáveis de template; preserva quebras de linha quando permitido (multilinha). */
export function sanitizeTemplateParam(value: string, preserveNewlines = false): string {
  if (preserveNewlines) {
    return String(value || "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }
  return String(value || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Extrai token RSVP (variável direta ou URL legada). */
export function extractRsvpToken(variables?: Record<string, string | number>): string {
  const direct = String(variables?.rsvp_token || "").trim();
  if (direct) return direct;
  for (const key of ["link_confirmar", "link_declinar"]) {
    const link = String(variables?.[key] || "").trim();
    const match = link.match(/\/convite\/([^/?#]+)\//i);
    if (match?.[1]) return decodeURIComponent(match[1]);
  }
  return "";
}

function rsvpButtonSuffix(token: string, action: "confirmar" | "declinar"): string {
  const clean = String(token || "").trim();
  if (!clean) return action;
  return `${clean}/${action}`;
}

/** URL pública HTTPS do banner (header obrigatório no convite_evento_axecloud). */
export function resolveEventBannerUrl(variables?: Record<string, string | number>): string {
  const fromVars = String(variables?.banner_url || variables?.bannerUrl || "").trim();
  if (fromVars.startsWith("https://")) return fromVars.slice(0, 2048);
  const fromEnv = String(process.env.WA_META_EVENT_DEFAULT_BANNER_URL || "").trim();
  if (fromEnv.startsWith("https://")) return fromEnv.slice(0, 2048);
  return DEFAULT_EVENT_BANNER_URL;
}

/**
 * convite_evento_axecloud
 * Header: imagem (banner do evento)
 * Corpo: {{1}} terreiro, {{2}} título, {{3}} data, {{4}} horário, {{5}} local
 * Botões URL (base https://axecloud.com.br/convite/): {token}/confirmar | {token}/declinar
 */
export function buildConviteEventoComponents(
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const nomeTerreiro = String(variables?.nome_terreiro || "Terreiro");
  const titulo = String(variables?.nome_evento || variables?.titulo_evento || "Evento");
  const data = String(variables?.data_evento || "");
  const hora = String(variables?.hora_evento || "");
  const local = String(
    variables?.local_evento || variables?.descricao_evento || variables?.descricao || "A confirmar"
  );
  const token = extractRsvpToken(variables);
  const bannerUrl = resolveEventBannerUrl(variables);

  const components: MetaTemplateComponent[] = [
    {
      type: "header",
      parameters: [{ type: "image", image: { link: bannerUrl } }],
    },
    {
      type: "body",
      parameters: [
        textParam(nomeTerreiro),
        textParam(titulo),
        textParam(data || "—"),
        textParam(hora || "—"),
        textParam(local, 1024),
      ],
    },
  ];

  if (token) {
    components.push(
      {
        type: "button",
        sub_type: "url",
        index: "0",
        parameters: [textParam(rsvpButtonSuffix(token, "confirmar"), 1024)],
      },
      {
        type: "button",
        sub_type: "url",
        index: "1",
        parameters: [textParam(rsvpButtonSuffix(token, "declinar"), 1024)],
      }
    );
  }

  return components;
}

/**
 * aviso_gira_axecloud — header: banner; corpo: {{1}} título, {{2}} data, {{3}} horário
 * aviso_gira_lembrete_membro_axecloud — corpo: {{1}} membro, {{2}} quando, {{3}} terreiro,
 *   {{4}} gira, {{5}} horário (+ footer na Meta)
 */
export function buildAvisoGiraComponents(
  variables?: Record<string, string | number>,
  nomeMembro?: string,
  nomeTerreiro?: string,
  templateNameOverride?: string | null
): MetaTemplateComponent[] {
  const titulo = String(variables?.nome_evento || variables?.titulo_evento || variables?.titulo || "Gira");
  const data = String(variables?.data_evento || "");
  const hora = String(variables?.hora_evento || "");
  const resolvedName =
    String(templateNameOverride || "").trim() || resolveMetaTemplateName("aviso_gira");

  if (isAvisoGiraLembreteMembroTemplate("aviso_gira", resolvedName)) {
    const eventYmd = String(variables?.data_evento_ymd || variables?.event_ymd || "").slice(0, 10);
    const quando = String(
      variables?.quando_gira || variables?.quando || resolveQuandoGiraLabel(eventYmd) || "em breve"
    ).trim();
    return [
      {
        type: "body",
        parameters: [
          textParam(String(variables?.nome_membro || variables?.nome_filho || nomeMembro || "Membro")),
          textParam(quando),
          textParam(String(variables?.nome_terreiro || nomeTerreiro || "Terreiro")),
          textParam(titulo),
          textParam(hora || "—"),
        ],
      },
    ];
  }

  const body: MetaTemplateComponent = {
    type: "body",
    parameters: [textParam(titulo), textParam(data || "—"), textParam(hora || "—")],
  };

  // Só o template original tem header de imagem; variantes Utility são corpo puro.
  if (resolvedName !== AVISO_GIRA_TEMPLATE) {
    return [body];
  }

  const bannerUrl = resolveEventBannerUrl(variables);
  return [
    {
      type: "header",
      parameters: [{ type: "image", image: { link: bannerUrl } }],
    },
    body,
  ];
}

export function buildContaAtivaComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>,
  templateOverride?: string | null
): MetaTemplateComponent[] {
  const v = variables || {};
  const registro = String(v.filho_login_id || "").trim();
  const email = String(v.email_filho || "").trim();
  const templateName = templateOverride || resolveMetaTemplateName("dados_acesso");
  if (v.member_access_link) {
    const phone = String(v.whatsapp_filho || '').replace(/\D/g, '');
    const login = email ? `E-mail: ${email}` : phone ? `WhatsApp: +${phone}` : `Registro: ${registro || 'disponível no cadastro'}`;
    return [{ type: 'body', parameters: [
      textParam(String(v.nome_filho || nomeMembro || 'Membro')),
      textParam(String(v.nome_terreiro || nomeTerreiro || 'Terreiro')),
      textParam(`Login — ${login} · Link direto: ${v.member_access_link} · Link temporário de uso único. Abra o link e defina sua nova senha para entrar.`, 512),
    ] }];
  }


  if (templateName === CONTA_MEMBRO_CADASTRO_TEMPLATE) {
    const loginDetail = v.senha_personalizada ? `Login: ${email || registro || '—'}` : email
      ? `Login: seu E-mail (${email}), WhatsApp ou Registro (${registro || "—"})`
      : `Login: seu WhatsApp ou Registro (${registro || "—"})`;
    const rawCpf = String(v.codigo_cpf || v.cpf_prefix || v.cpf || v.senha_acesso || "").replace(/\D/g, "");
    const senhaValue = v.senha_personalizada ? String(v.senha_acesso || '') : rawCpf.length >= 6 ? rawCpf.slice(0, 6) : String(v.senha || 'Solicite sua senha à zeladoria');
    const credencialText = `${loginDetail} · Senha: ${senhaValue} · Link: https://axecloud.com.br/entrar?modo=filho`;
    return [
      {
        type: "body",
        parameters: [
          textParam(String(v.nome_filho || nomeMembro || "Membro")),
          textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
          textParam(credencialText, 512),
        ],
      },
    ];
  }

  if (templateName === CONTA_MEMBRO_PORTAL_TEMPLATE) {
    const loginDetail = email
      ? `Seu login é seu E-mail (${email}), WhatsApp ou Registro (${registro || "—"}).`
      : `Seu login é seu WhatsApp ou registro ${registro || "—"}.`;
    const credencialText = `${loginDetail} Senha: ${v.senha_acesso || 'Solicite sua senha à zeladoria'}.`;
    return [
      {
        type: "body",
        parameters: [
          textParam(String(v.nome_filho || nomeMembro || "Membro")),
          textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
          textParam(credencialText, 512),
        ],
      },
    ];
  }

  return [
    {
      type: "body",
      parameters: [
        textParam(String(v.nome_filho || nomeMembro || "Membro")),
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
        textParam(v.senha_personalizada ? `${registro || '—'} · Senha: ${v.senha_acesso || ''}` : registro || "—"),
      ],
    },
  ];
}

/**
 * boas_vindas_zelador_conta_axecloud — {{1}} zelador (tom humanizado + orientações)
 * Legado boas_vindas_zelador_axecloud — {{1}} zelador, {{2}} terreiro, {{3}} e-mail
 * Botão estático: https://axecloud.com.br/instrucoes
 */
export function buildBoasVindasZeladorComponents(
  nomeZelador: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  const nome = textParam(String(v.nome_zelador || nomeZelador || "Zelador"));
  const templateName = resolveMetaTemplateName("boas_vindas_zelador");
  if (templateName === BOAS_VINDAS_ZELADOR_LEGACY_TEMPLATE) {
    return [
      {
        type: "body",
        parameters: [
          nome,
          textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
          textParam(String(v.email || v.login_email || "—")),
        ],
      },
    ];
  }
  return [
    {
      type: "body",
      parameters: [nome],
    },
  ];
}

/**
 * acesso_membro_guia_axecloud / conta_ativa_axecloud —
 * {{1}} membro, {{2}} terreiro, {{3}} registro
 */
export function buildGuiaMembroComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  return buildContaAtivaComponents(nomeMembro, nomeTerreiro, variables);
}

/**
 * aviso_portal_axecloud — corpo: {{1}} filho, {{2}} terreiro
 * Comunicado completo vai em texto livre na sequência (janela 24h).
 */
export function buildAvisoPortalComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  return [
    {
      type: "body",
      parameters: [
        textParam(String(v.nome_filho || nomeMembro || "Membro")),
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
      ],
    },
  ];
}

/** 2ª mensagem (texto livre): título + conteúdo do aviso após template aviso_portal_axecloud. */
export function buildTransmissaoFollowUpText(
  nomeTerreiro: string,
  variables: Record<string, string | number> | undefined,
  zelador?: string
): string {
  const v = variables || {};
  const raw = String(
    v.comunicado || v.conteudo_aviso || v.mensagem || v.message || ""
  ).trim();
  if (!raw) return "";
  const assinatura = buildTerreiroAssinatura(zelador, nomeTerreiro);
  return `${raw}\n\n${assinatura}`.trim().slice(0, 4096);
}

/** 2ª mensagem: só Registro + Senha (entregue preferencialmente via template Meta). */
export function buildCredentialsFollowUpText(
  variables: Record<string, string | number>
): string {
  const loginId = String(variables.filho_login_id || "").trim();
  const senha = String(variables.senha_acesso || "").trim();
  if (!loginId || !senha) return "";
  return `Registro: ${loginId}\nSenha: ${senha}`;
}

/** Components para template de credenciais: {{1}} registro, {{2}} senha/código. */
export function buildCredenciaisAcessoComponents(
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  const loginId = String(v.filho_login_id || "").trim() || "—";
  const senha = String(v.senha_acesso || "").trim() || "—";
  return [
    {
      type: "body",
      parameters: [textParam(loginId), textParam(senha)],
    },
  ];
}

/**
 * Fallback em aviso_geral_axecloud: {{1}} nome, {{2}} "Registro: … | Senha: …"
 * Usado enquanto o template dedicado de credenciais não estiver aprovado.
 */
export function buildCredentialsPackedInAvisoGeralComponents(
  nomeMembro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const text = buildCredentialsFollowUpText(variables || {});
  return [
    {
      type: "body",
      parameters: [
        textParam(String(variables?.nome_filho || nomeMembro || "Membro")),
        textParam(text.replace(/\n+/g, " · ") || "Dados de acesso no AxéCloud", 256),
      ],
    },
  ];
}

export function resolveCredenciaisTemplateName(): string {
  return (
    String(process.env.WA_META_TEMPLATE_CREDENCIAIS_ACESSO || "").trim() ||
    "credenciais_acesso_axecloud"
  );
}

/** Template dedicado de OTP / recuperação de senha do zelador (Autenticação Meta). */
export function resolveForgotPasswordTemplateName(): string {
  return (
    String(
      process.env.WA_META_TEMPLATE_FORGOT_PASSWORD ||
        process.env.WA_META_TEMPLATE_RECUPERAR_SENHA ||
        ""
    ).trim() || "recuperar_senha_axecloud"
  );
}

/** Texto livre (só funciona na janela de 24h da Meta). */
export function buildForgotPasswordFreeText(loginEmail: string, code: string): string {
  const email = String(loginEmail || "").trim() || "seu login";
  const otp = String(code || "").replace(/\D/g, "").slice(0, 6);
  return (
    `🔐 *AxéCloud — recuperação de senha*\n\n` +
    `Seu código para redefinir a senha do login *${email}*:\n\n` +
    `*${otp}*\n\n` +
    `Válido por 10 minutos. Se não solicitou, ignore esta mensagem.`
  );
}

/**
 * Template de autenticação Meta (OTP).
 * Corpo + botão "Copiar código": só {{1}} = código (sem e-mail).
 * Ver: https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-message-templates/auth-otp-template-messages
 */
export function buildForgotPasswordOtpComponents(
  _loginEmail: string,
  code: string
): MetaTemplateComponent[] {
  const otp = String(code || "").replace(/\D/g, "").slice(0, 8) || "000000";
  return [
    {
      type: "body",
      parameters: [textParam(otp)],
    },
    {
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [textParam(otp)],
    },
  ];
}

/**
 * Fallback em aviso_geral_axecloud: {{1}} login, {{2}} "Código de recuperação: …"
 */
export function buildForgotPasswordPackedInAvisoGeralComponents(
  loginEmail: string,
  code: string
): MetaTemplateComponent[] {
  const email = String(loginEmail || "").trim() || "Zelador";
  const otp = String(code || "").replace(/\D/g, "").slice(0, 6) || "------";
  return [
    {
      type: "body",
      parameters: [
        textParam(email),
        textParam(`Código de recuperação: ${otp} (válido por 10 minutos)`, 256),
      ],
    },
  ];
}

/**
 * mural_aviso_axecloud — corpo: {{1}} filho, {{2}} terreiro, {{3}} título do aviso
 */
export function buildMuralAvisoComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const titulo = String(variables?.titulo_aviso || variables?.titulo || "Novo aviso").trim() || "Novo aviso";
  return [
    {
      type: "body",
      parameters: [
        textParam(nomeMembro || "Membro"),
        textParam(nomeTerreiro || "Terreiro"),
        textParam(titulo, 120),
      ],
    },
  ];
}

/**
 * financeiro_axecloud — corpo: {{1}} filho, {{2}} valor, {{3}} vencimento, {{4}} terreiro
 */
export function buildFinanceiroComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  return [
    {
      type: "body",
      parameters: [
        textParam(String(v.nome_filho || nomeMembro || "Membro")),
        textParam(String(v.valor_mensalidade || v.valor || "—")),
        textParam(String(v.data_vencimento || "—")),
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
      ],
    },
  ];
}

/**
 * mensalidade_disponivel_axecloud / lembrete_mensalidade_pendente_axecloud / mensalidade_vence_hoje_axecloud
 * corpo: {{1}} filho, {{2}} mês/ano, {{3}} valor, {{4}} terreiro
 */
export function buildMensalidadeCompetenciaComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  return [
    {
      type: "body",
      parameters: [
        textParam(String(v.nome_filho || nomeMembro || "Membro")),
        textParam(String(v.mes_ano || v.competencia || "—")),
        textParam(String(v.valor_mensalidade || v.valor || "—")),
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
      ],
    },
  ];
}

/**
 * cobranca_mensalidade_axecloud — corpo: {{1}} filho, {{2}} mês/ano, {{3}} valor, {{4}} terreiro
 */
export function buildCobrancaMensalidadeComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  return [
    {
      type: "body",
      parameters: [
        textParam(String(v.nome_filho || nomeMembro || "Membro")),
        textParam(String(v.mes_ano || "—")),
        textParam(String(v.valor || "—")),
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
      ],
    },
  ];
}

/**
 * cobranca_cantina_axecloud / cobranca_lojinha_axecloud — corpo: {{1}} médium, {{2}} terreiro, {{3}} valor em aberto, {{4}} chave pix
 */
export function buildCobrancaCantinaComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  const valor = String(v.valor || v.saldo_pendente || "0,00");
  const chavePix = String(v.chave_pix || v.chavePix || "Consulte o zelador");
  return [
    {
      type: "body",
      parameters: [
        textParam(String(v.nome_filho || nomeMembro || "Membro")),
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
        textParam(valor),
        textParam(chavePix),
      ],
    },
  ];
}

/**
 * mensalidade_vencida_axecloud — corpo: {{1}} filho, {{2}} mês/ano, {{3}} valor, {{4}} terreiro, {{5}} data_vencimento
 */
export function buildMensalidadeVencidaComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  return [
    {
      type: "body",
      parameters: [
        textParam(String(v.nome_filho || nomeMembro || "Membro")),
        textParam(String(v.mes_ano || v.competencia || "—")),
        textParam(String(v.valor || v.valor_mensalidade || "—")),
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
        textParam(String(v.data_vencimento || "—")),
      ],
    },
  ];
}

/**
 * mensalidade_confirmada_axecloud — corpo: {{1}} filho, {{2}} competência, {{3}} valor, {{4}} terreiro
 */
export function buildMensalidadeConfirmadaComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  return [
    {
      type: "body",
      parameters: [
        textParam(String(v.nome_filho || nomeMembro || "Membro")),
        textParam(String(v.competencia || "—")),
        textParam(String(v.valor || "—")),
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
      ],
    },
  ];
}

/**
 * estoque_critico_axecloud — corpo: {{1}} lista_itens, {{2}} quantidade_itens, {{3}} terreiro
 */
export function buildEstoqueCriticoComponents(
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  return [
    {
      type: "body",
      parameters: [
        textParam(String(v.lista_itens || v.item_nome || "—")),
        textParam(String(v.quantidade_itens ?? v.quantidade ?? "1")),
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
      ],
    },
  ];
}

/**
 * pedido_reza_novo_zelador_axecloud — corpo: {{1}} terreiro, {{2}} fiel, {{3}} categoria
 */
export function buildPedidoRezaNovoZeladorComponents(
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  return [
    {
      type: "body",
      parameters: [
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
        textParam(String(v.nome_fiel || "Fiel")),
        textParam(String(v.categoria || "Pedido de amparo")),
      ],
    },
  ];
}

/**
 * novo_cadastro_terreiro_ops_axecloud — alerta interno de novo terreiro.
 * Corpo: {{1}} terreiro · {{2}} zelador · {{3}} contato (e-mail, WA, origem)
 */
export function buildOpsNovoCadastroComponents(opts: {
  nome_terreiro: string;
  nome_zelador?: string | null;
  email: string;
  whatsapp?: string | null;
  origem: string;
}): MetaTemplateComponent[] {
  const contato = [
    opts.email ? `E-mail: ${opts.email}` : null,
    opts.whatsapp ? `WhatsApp: ${opts.whatsapp}` : null,
    `origem ${opts.origem || "site"}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return [
    {
      type: "body",
      parameters: [
        textParam(String(opts.nome_terreiro || "Terreiro")),
        textParam(String(opts.nome_zelador || "").trim() || "nao informado"),
        textParam(contato || "sem contato", 900),
      ],
    },
  ];
}

export function resolveOpsAlertTemplateName(): string {
  return (
    String(process.env.WA_META_TEMPLATE_OPS_ALERT || "").trim() || OPS_NOVO_CADASTRO_TEMPLATE
  );
}

/**
 * resumo_disparo_gira_axecloud — {{1}} zelador · {{2}} evento · {{3}} resumo numérico
 */
export function buildResumoDisparoGiraComponents(opts: {
  nome_zelador: string;
  evento_rotulo: string;
  resumo: string;
}): MetaTemplateComponent[] {
  // A Meta rejeita quebras de linha (\n) em parâmetros de template (#132018). Normalizamos para " · "
  const singleLineText =
    sanitizeTemplateParam(String(opts.resumo || "Sem dados").replace(/\n+/g, " · "), false).slice(0, 950) || "-";
  return [
    {
      type: "body",
      parameters: [
        textParam(String(opts.nome_zelador || "Zelador")),
        textParam(String(opts.evento_rotulo || "Gira/Evento")),
        { type: "text", text: singleLineText },
      ],
    },
  ];
}

export function resolveResumoDisparoGiraTemplateName(): string {
  return (
    String(process.env.WA_META_TEMPLATE_RESUMO_DISPARO_GIRA || "").trim() ||
    RESUMO_DISPARO_GIRA_TEMPLATE
  );
}

export function resolveFalhaAcessoMembroZeladorTemplateName(): string {
  const custom = String(process.env.META_WA_TEMPLATE_FALHA_ACESSO_ZELADOR || "").trim();
  if (custom) return custom;
  return "conta_membro_aviso_zelador_axc";
}

export function buildFalhaAcessoMembroZeladorComponents(opts: {
  nome_zelador: string;
  nome_filho: string;
  whatsapp_cadastro: string;
  registro: string;
  senha: string;
  dados_manuais: string;
}): MetaTemplateComponent[] {
  return [
    {
      type: "body",
      parameters: [
        { type: "text", text: sanitizeTemplateParam(opts.nome_zelador || "Zelador(a)") },
        { type: "text", text: sanitizeTemplateParam(opts.nome_filho || "Membro") },
        { type: "text", text: sanitizeTemplateParam(opts.dados_manuais || "Verifique no painel") },
      ],
    },
  ];
}

/**
 * pedido_reza_aceito_fiel_axecloud — corpo: {{1}} fiel, {{2}} terreiro
 */
export function buildPedidoRezaAceitoFielComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  return [
    {
      type: "body",
      parameters: [
        textParam(String(v.nome_fiel || nomeMembro || "Fiel")),
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
      ],
    },
  ];
}

/** Extrai token de presença (variável direta ou URL). */
export function extractPresencaToken(variables?: Record<string, string | number>): string {
  const direct = String(variables?.checkin_token || variables?.presenca_token || "").trim();
  if (direct) return direct;
  const link = String(variables?.link_checkin || "").trim();
  const match = link.match(/\/presenca\/([^/?#]+)/i);
  if (match?.[1]) return decodeURIComponent(match[1]);
  return "";
}

/**
 * acesso_evento_visitante_axecloud
 * Corpo: {{1}} visitante, {{2}} evento, {{3}} terreiro, {{4}} nº de atendimento, {{5}} data, {{6}} horário
 * Botão URL: https://axecloud.com.br/presenca/{{1}} → token
 * O link abre a câmera do celular para escanear o QR da portaria (tablet).
 *
 * Obs.: não use a palavra "senha" no texto do modelo Meta — costuma ser rejeitado em Utilidade
 * (a Meta reserva "senha/código" para categoria Autenticação).
 */
export function buildSenhaEventoVisitanteComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  const token = extractPresencaToken(v);
  const components: MetaTemplateComponent[] = [
    {
      type: "body",
      parameters: [
        textParam(String(v.nome_visitante || nomeMembro || "Visitante")),
        textParam(String(v.nome_evento || "Evento")),
        textParam(String(v.nome_terreiro || nomeTerreiro || "Terreiro")),
        textParam(String(v.numero_senha ?? "—")),
        textParam(String(v.data_evento || "—")),
        textParam(String(v.hora_evento || "—")),
      ],
    },
  ];

  if (token) {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [textParam(token, 1024)],
    });
  }

  return components;
}

export function isMensagemLivreTemplate(tipo: string): boolean {
  const name = resolveMetaTemplateName(tipo);
  return name === MENSAGEM_LIVRE_TERREIRO_TEMPLATE;
}

/** Assinatura automática da casa (única parte fixa além do texto do zelador). */
export function buildTerreiroAssinatura(
  zelador: string | undefined,
  nomeTerreiro: string,
  options?: { asciiOnly?: boolean }
): string {
  const casa = String(nomeTerreiro || "Terreiro").trim();
  const lider = String(zelador || "").trim();
  const sep = options?.asciiOnly ? " - " : " · ";
  const prefix = options?.asciiOnly ? "- " : "— ";
  if (lider) return `${prefix}${lider}${sep}${casa}`;
  return `${prefix}${casa}`;
}

/** Texto que o filho recebe: saudação opcional + mensagem do zelador + assinatura. */
export function buildSignedWhatsAppBody(
  nomeMembro: string,
  nomeTerreiro: string,
  userText: string,
  zelador?: string,
  options?: { includeGreeting?: boolean }
): string {
  const msg = String(userText || "").trim().replace(/\s+/g, " ");
  const assinatura = buildTerreiroAssinatura(zelador, nomeTerreiro);
  const lines: string[] = [];
  if (options?.includeGreeting !== false) {
    lines.push(`Paz e Luz, ${String(nomeMembro || "Membro").trim()}!`, "");
  }
  if (msg) lines.push(msg);
  lines.push("", assinatura);
  return lines.join("\n").trim().slice(0, 1024);
}

/** Corpo em uma linha para variáveis de template Meta (comunicado / mensagem livre). */
export function buildSignedWhatsAppTemplateParam(
  nomeTerreiro: string,
  userText: string,
  zelador?: string
): string {
  const msg = sanitizeTemplateParam(userText);
  const assinatura = sanitizeTemplateParam(
    buildTerreiroAssinatura(zelador, nomeTerreiro, { asciiOnly: true })
  );
  if (!msg) return assinatura.slice(0, 1024) || "Comunicado do terreiro.";
  return `${msg} ${assinatura}`.slice(0, 1024);
}

/** Texto completo em uma variável — equivalente ao texto livre da Evolution (saudação + aviso + assinatura). */
export function buildBroadcastMensagemLivreTemplateParam(
  nomeMembro: string,
  nomeTerreiro: string,
  userText: string,
  zelador?: string
): string {
  const body = buildSignedWhatsAppBody(nomeMembro, nomeTerreiro, userText, zelador, {
    includeGreeting: true,
  });
  return sanitizeTemplateParam(body.replace(/\n+/g, " ")).slice(0, 1024);
}

/**
 * mensagem_livre_terreiro_axecloud — corpo: {{1}} texto completo (mensagem + assinatura)
 */
export function buildMensagemLivreComponents(signedBody: string): MetaTemplateComponent[] {
  return [
    {
      type: "body",
      parameters: [textParam(signedBody, 1024)],
    },
  ];
}

/**
 * comunicado_terreiro_axecloud — corpo: {{1}} membro, {{2}} terreiro, {{3}} mensagem + assinatura
 */
export function buildComunicadoTerreiroComponents(
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>
): MetaTemplateComponent[] {
  const v = variables || {};
  const rawMsg = String(
    v.comunicado || v.mensagem || v.message || v.texto || ""
  ).trim();
  // {{3}} = só o texto do zelador (sem assinatura) — variáveis com —/· quebravam entrega na Meta.
  const comunicado =
    sanitizeTemplateParam(rawMsg).slice(0, 1024) ||
    "Comunicado do terreiro. Acesse o AxéCloud para mais detalhes.";
  return [
    {
      type: "body",
      parameters: [
        textParam(nomeMembro || "Membro"),
        textParam(nomeTerreiro || "Terreiro"),
        textParam(comunicado, 1024),
      ],
    },
  ];
}

/**
 * aviso_geral_axecloud (fallback) — corpo: {{1}} membro, {{2}} terreiro ou sistema
 */
export function buildMetaTemplateComponents(
  nomeMembro: string,
  nomeTerreiro: string
): MetaTemplateComponent[] {
  return [
    {
      type: "body",
      parameters: [textParam(nomeMembro || "Membro"), textParam(nomeTerreiro || "Terreiro")],
    },
  ];
}

/** Monta components Evolution v2 conforme o template Meta do tipo. */
export function buildMetaTemplateComponentsForTipo(
  tipo: string,
  nomeMembro: string,
  nomeTerreiro: string,
  variables?: Record<string, string | number>,
  templateNameOverride?: string | null
): MetaTemplateComponent[] {
  const t = normalizeTipo(tipo);
  if(t==='aniversario'||t==='aniversario_resumo'){
    const texts=t==='aniversario'?[nomeMembro,nomeTerreiro]:[nomeTerreiro,String(variables?.aniversariantes||'Consulte o painel da casa')];
    return [{type:'body',parameters:texts.map(text=>({type:'text' as const,text:String(text).replace(/\s+/g,' ').trim()}))}];
  }

  if (isConviteEventoTemplate(tipo)) {
    return buildConviteEventoComponents(variables);
  }
  if (isAvisoGiraTemplate(tipo)) {
    return buildAvisoGiraComponents(variables, nomeMembro, nomeTerreiro, templateNameOverride);
  }
  if (isContaAtivaTemplate(tipo) || isDadosAcessoTemplate(tipo)) {
    return buildContaAtivaComponents(nomeMembro, nomeTerreiro, variables, templateNameOverride);
  }
  if (t === "boas_vindas_zelador") {
    return buildBoasVindasZeladorComponents(nomeMembro, nomeTerreiro, variables);
  }
  if (t === "guia_membro") {
    return buildGuiaMembroComponents(nomeMembro, nomeTerreiro, variables);
  }
  if (isMuralAvisoTemplate(tipo)) {
    return buildMuralAvisoComponents(nomeMembro, nomeTerreiro, variables);
  }
  if (t === "financeiro") {
    const name = resolveMetaTemplateName(tipo);
    if (name === FINANCEIRO_TEMPLATE || name.startsWith("financeiro_")) {
      return buildFinanceiroComponents(nomeMembro, nomeTerreiro, variables);
    }
    return buildMensalidadeCompetenciaComponents(nomeMembro, nomeTerreiro, variables);
  }
  if (t === "mensalidade_pendente" || t === "mensalidade_disponivel" || t === "mensalidade_vence_hoje") {
    const name = resolveMetaTemplateName(tipo);
    if (name === FINANCEIRO_TEMPLATE || name.startsWith("financeiro_")) {
      return buildFinanceiroComponents(nomeMembro, nomeTerreiro, variables);
    }
    if (name === MENSALIDADE_VENCE_HOJE_TEMPLATE || name === MENSALIDADE_DISPONIVEL_TEMPLATE) {
      return buildMensalidadeCompetenciaComponents(nomeMembro, nomeTerreiro, variables);
    }
    return buildMensalidadeCompetenciaComponents(nomeMembro, nomeTerreiro, variables);
  }
  if (t === "mensalidade_vencida") {
    return buildMensalidadeVencidaComponents(nomeMembro, nomeTerreiro, variables);
  }
  if (t === "cobranca_mensalidade") {
    return buildCobrancaMensalidadeComponents(nomeMembro, nomeTerreiro, variables);
  }
  if (t === "cobranca_cantina" || t === "cobranca_lojinha") {
    return buildCobrancaCantinaComponents(nomeMembro, nomeTerreiro, variables);
  }
  if (t === "mensalidade_confirmada") {
    return buildMensalidadeConfirmadaComponents(nomeMembro, nomeTerreiro, variables);
  }
  if (t === "estoque_critico") {
    return buildEstoqueCriticoComponents(nomeTerreiro, variables);
  }
  if (t === "pedido_reza_novo_zelador") {
    return buildPedidoRezaNovoZeladorComponents(nomeTerreiro, variables);
  }
  if (t === "pedido_reza_aceito_fiel") {
    return buildPedidoRezaAceitoFielComponents(nomeMembro, nomeTerreiro, variables);
  }
  if (t === "senha_evento_visitante") {
    return buildSenhaEventoVisitanteComponents(nomeMembro, nomeTerreiro, variables);
  }
  if (t === "forgot_password" || t === "recuperar_senha" || t === "otp" || t === "codigo_verificacao") {
    const code = String(variables?.codigo || variables?.otp || variables?.code || "").trim();
    const email = String(variables?.login_email || variables?.email || nomeMembro || "").trim();
    return buildForgotPasswordOtpComponents(email, code);
  }
  if (
    t === "broadcast" ||
    t === "teste" ||
    t === "transmissao_aviso" ||
    t === "mural_aviso"
  ) {
    if (isAvisoPortalTemplate(tipo)) {
      return buildAvisoPortalComponents(nomeMembro, nomeTerreiro, variables);
    }

    const rawMsg = String(
      variables?.comunicado ||
        variables?.mensagem ||
        variables?.message ||
        variables?.texto ||
        variables?.conteudo_aviso ||
        ""
    ).trim();
    const zelador = String(variables?.zelador || variables?.nome_zelador || "") || undefined;

    if (isMensagemLivreTemplate(tipo)) {
      const signed = buildBroadcastMensagemLivreTemplateParam(
        nomeMembro,
        nomeTerreiro,
        rawMsg,
        zelador
      );
      return buildMensagemLivreComponents(signed);
    }
    return buildComunicadoTerreiroComponents(nomeMembro, nomeTerreiro, {
      ...variables,
      comunicado: rawMsg,
    });
  }
  return buildMetaTemplateComponents(nomeMembro, nomeTerreiro);
}

/** Texto legível para whatsapp_logs (não é enviado à Meta). */
export function buildWhatsAppAuditMessage(
  tipo: string,
  variables: Record<string, string | number> | undefined,
  nomeMembro: string,
  nomeTerreiro: string
): string {
  const v = variables || {};
  const normalized = String(tipo || "").toLowerCase();

  if (normalized === "convite_evento") {
    const convidado = String(v.nome_convidado || nomeMembro);
    const evento = String(v.nome_evento || "Evento");
    const data = String(v.data_evento || "");
    const hora = String(v.hora_evento || "");
    const terreiro = String(v.nome_terreiro || nomeTerreiro);
    const local = String(v.local_evento || v.descricao_evento || v.descricao || "");
    const token = extractRsvpToken(v);
    const rsvp = token ? ` · RSVP ${token}` : "";
    const localPart = local ? ` · ${local}` : "";
    return `Convite: ${convidado} — ${evento} (${data} ${hora}) · ${terreiro}${localPart}${rsvp}`;
  }

  if (normalized === "aviso_gira") {
    const titulo = String(v.nome_evento || v.titulo_evento || "Gira");
    const banner = String(v.banner_url || "");
    const bannerPart = banner ? ` · banner` : "";
    const quando = String(v.quando_gira || "").trim();
    const quandoPart = quando ? ` · ${quando}` : "";
    return `Gira (corrente): ${titulo} — ${v.data_evento || ""} ${v.hora_evento || ""}${quandoPart}${bannerPart}`.trim();
  }

  if (normalized === "dados_acesso") {
    const nome = String(v.nome_filho || nomeMembro);
    const loginId = String(v.filho_login_id || "");
    const senha = String(v.senha_acesso || "");
    const loginUrl = v.member_access_link ? resolveFilhoLoginPublicUrl() : String(v.login_url || resolveFilhoLoginPublicUrl());
    const idPart = loginId ? ` · Registro: ${loginId}` : "";
    const senhaPart = v.member_access_link ? ' · Link seguro enviado (oculto no histórico)' : senha ? ' · Senha enviada (oculta no histórico)' : '';
    return `Dados de acesso: ${nome}${idPart}${senhaPart} · ${loginUrl} · No app: giras, mensalidade, obrigações, recados e chat · Guia: https://axecloud.com.br/instrucoes/membro`;
  }

  if (normalized === "boas_vindas_zelador") {
    return `Boas-vindas zelador: ${v.nome_zelador || nomeMembro} · ${v.nome_terreiro || nomeTerreiro} · ${v.email || ""}`;
  }

  if (normalized === "guia_membro") {
    const loginId = String(v.filho_login_id || "").trim();
    const idPart = loginId ? ` · Registro: ${loginId}` : "";
    return `Acesso membro: ${v.nome_filho || nomeMembro} · ${v.nome_terreiro || nomeTerreiro}${idPart}`;
  }

  if (normalized === "transmissao_aviso" || normalized === "mural_aviso") {
    const titulo = String(v.titulo_aviso || v.titulo || "Novo aviso");
    const corpo = String(v.conteudo_aviso || v.comunicado || "").trim();
    return `Transmissão: ${nomeMembro} · ${nomeTerreiro} · "${titulo}"${corpo ? ` · ${corpo.slice(0, 80)}` : ""}`;
  }

  if (normalized === "broadcast" || normalized === "teste") {
    const msg = String(v.comunicado || v.mensagem || v.message || "").trim();
    return `Comunicado: ${nomeMembro} · ${nomeTerreiro}${msg ? ` · "${msg.slice(0, 80)}${msg.length > 80 ? "…" : ""}"` : ""}`;
  }

  if (normalized === "financeiro") {
    return `Financeiro: ${v.nome_filho || nomeMembro} · R$ ${v.valor_mensalidade || v.valor || "—"} · venc. ${v.data_vencimento || "—"} · ${v.nome_terreiro || nomeTerreiro}`;
  }

  if (normalized === "mensalidade_disponivel") {
    return `Mensalidade disponível: ${v.nome_filho || nomeMembro} · ${v.mes_ano || "—"} · R$ ${v.valor_mensalidade || v.valor || "—"} · ${v.nome_terreiro || nomeTerreiro}`;
  }

  if (normalized === "mensalidade_pendente") {
    return `Mensalidade pendente: ${v.nome_filho || nomeMembro} · ${v.mes_ano || "—"} · R$ ${v.valor_mensalidade || v.valor || "—"} · ${v.nome_terreiro || nomeTerreiro}`;
  }

  if (normalized === "mensalidade_vence_hoje") {
    return `Mensalidade vence hoje: ${v.nome_filho || nomeMembro} · ${v.mes_ano || "—"} · R$ ${v.valor_mensalidade || v.valor || "—"} · ${v.nome_terreiro || nomeTerreiro}`;
  }

  if (normalized === "cobranca_mensalidade") {
    return `Cobrança: ${v.nome_filho || nomeMembro} · ${v.mes_ano || "—"} · R$ ${v.valor || "—"} · ${v.nome_terreiro || nomeTerreiro}`;
  }

  if (normalized === "mensalidade_confirmada") {
    return `Confirmada: ${v.nome_filho || nomeMembro} · ${v.competencia || "—"} · R$ ${v.valor || "—"} · ${v.nome_terreiro || nomeTerreiro}`;
  }

  if (normalized === "estoque_critico") {
    const total = v.quantidade_itens ?? v.quantidade ?? "—";
    const lista = String(v.lista_itens || v.item_nome || v.item || "—").replace(/\n/g, " | ");
    return `Estoque crítico: ${total} item(ns) · ${lista} · ${v.nome_terreiro || nomeTerreiro}`;
  }

  if (normalized === "pedido_reza_novo_zelador") {
    return `Pedido reza (zelador): ${v.nome_fiel || "—"} · ${v.categoria || "—"} · ${v.nome_terreiro || nomeTerreiro}`;
  }

  if (normalized === "pedido_reza_aceito_fiel") {
    return `Pedido aceito: ${v.nome_fiel || nomeMembro} · ${v.nome_terreiro || nomeTerreiro}`;
  }

  if (normalized === "senha_evento_visitante") {
    const senha = String(v.numero_senha ?? "—");
    const evento = String(v.nome_evento || "Evento");
    return `Senha visitante: ${v.nome_visitante || nomeMembro} · ${evento} · #${senha} · ${v.nome_terreiro || nomeTerreiro}`;
  }

  return `[${tipo}] ${nomeMembro} · ${nomeTerreiro}`;
}
