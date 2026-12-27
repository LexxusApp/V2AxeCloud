import { useEffect, useState } from "react";
import { apiJson } from "@/lib/api";

type Source = "nginx" | "app" | "web" | "auth" | "ssh" | "fail2ban" | "configuration" | "cloudflare" | "cloudflare_config";
type Availability = "ok" | "unavailable" | "partial";
type Severity = "info" | "medium" | "high" | "critical";
type SecurityEvent = {
  id: string;
  at: string;
  source: Source;
  action: string;
  ip: string | null;
  route: string | null;
  method: string | null;
  status: number | null;
  country?: string | null;
  severity?: Severity;
  outcome?: "blocked" | "success" | "response";
};
type Counts = { total: number; blocked: number; success: number; critical: number };
type SecurityAudit = {
  rows: SecurityEvent[];
  truncated: boolean;
  sources: Partial<Record<Source, Availability>>;
  total: number;
  updatedAt?: string;
  cloudflareUpdatedAt?: string;
  summary: { day: Counts; week: Counts; repeated: { ip: string; count: number }[]; critical: SecurityEvent[] };
};

const SOURCE_LABELS: Record<Source, string> = {
  nginx: "Nginx admin", app: "Aplicação", web: "Nginx web", auth: "Autenticação",
  ssh: "SSH", fail2ban: "Fail2Ban", configuration: "Configuração", cloudflare: "Cloudflare", cloudflare_config: "Regras Cloudflare",
};
const SEVERITY_LABELS: Record<Severity, string> = { info: "Informativa", medium: "Média", high: "Alta", critical: "Crítica" };
const OUTCOME_LABELS = { blocked: "Recusado / mitigado", success: "Ação concluída", response: "Resposta registrada" };
const ACTION_LABELS: Record<string, string> = {
  "nginx.missing_authorization": "Requisição sem autorização",
  "nginx.denied_request": "Requisição recusada",
  "auth.unauthorized_attempt": "Acesso administrativo negado",
  "auth.login_failed": "Falha de login",
  "security.unauthorized_account_contained": "Conta irregular restringida",
  "security.unverified_directory_claim_revoked": "Vínculo de diretório revogado",
  "nginx.admin_session_verified": "Sessão administrativa verificada",
  "auth.login_success": "Login autenticado",
  "auth.invalid_credentials": "Credenciais inválidas",
  "auth.authentication_denied": "Autenticação recusada",
  "auth.invalid_token": "Token ou sessão inválida",
  "auth.invalid_session": "Sessão administrativa inválida",
  "auth.native_login": "Login confirmado pelo provedor de autenticação",
  "auth.native_registration": "Cadastro confirmado pelo provedor",
  "auth.confirmed_unauthorized_login": "Login confirmado de conta irregular",
  "auth.confirmed_unauthorized_registration": "Cadastro confirmado de conta irregular",
  "auth.expired_otp": "Código expirado",
  "auth.rate_limited": "Limite de autenticação",
  "nginx.scanner": "Varredura automatizada",
  "nginx.injection_pattern": "Padrão de injeção / exploração",
  "nginx.rate_limited": "Limite de requisições",
  "nginx.api_access_denied": "Acesso à API recusado",
  "ssh.login_accepted": "Conexão SSH aceita",
  "ssh.unrecognized_login": "Conexão SSH com método ou chave não reconhecida",
  "ssh.login_denied": "Conexão SSH recusada",
  "fail2ban.ban": "IP bloqueado",
  "fail2ban.unban": "Bloqueio expirado / removido",
  "security.configuration_changed": "Configuração de segurança alterada",
  "security.cloudflare_rules_changed": "Regra de segurança do Cloudflare alterada",
  "security.cross_tenant_denied": "Acesso a outro terreiro recusado",
  "security.permission_denied": "Permissão de acesso recusada",
  "account.password-reset-requested": "Redefinição de senha solicitada",
  "account.password-reset-completed": "Redefinição de senha concluída",
  "account.password-changed": "Senha alterada",
  "account.email-changed": "E-mail alterado",
  "filho.password.reset_completed": "Senha de membro redefinida",
  "filho.password.set_via_link": "Senha de membro definida",
  "tenant.password-reset": "Senha redefinida pelo administrador",
  "tenant.role-set": "Privilégio alterado",
  "cloudflare.block": "Bloqueio do WAF",
  "cloudflare.managed_challenge": "Desafio de segurança",
  "cloudflare.managed_challenge_bypassed": "Desafio dispensado",
  "cloudflare.managed_challenge_non_interactive_solved": "Desafio automático resolvido",
  "cloudflare.managed_challenge_interactive_solved": "Desafio interativo resolvido",
};

const displayDate = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "medium",
  timeZone: "America/Sao_Paulo",
});
const filterDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });

export function SecurityAuditPanel() {
  const [date, setDate] = useState("");
  const [source, setSource] = useState<Source | "">("");
  const [severity, setSeverity] = useState<Severity | "">("");
  const [ip, setIp] = useState("");
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<SecurityAudit | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    const params = new URLSearchParams();
    if (date) params.set("date", date);
    if (source) params.set("source", source);
    if (severity) params.set("severity", severity);
    if (ip) params.set("ip", ip);
    if (page) params.set("page", String(page));
    apiJson<SecurityAudit>(`/api/admin-console/security-audit?${params}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [date, source, severity, ip, page, refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setRefresh((value) => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="space-y-4">
      {result?.summary && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ["Recusas · 24h", result.summary.day.blocked],
              ["Recusas · 7 dias", result.summary.week.blocked],
              ["Ações concluídas · 7 dias", result.summary.week.success],
              ["Sinais críticos · 7 dias", result.summary.week.critical],
            ].map(([label, count]) => (
              <div key={label} className="admin-panel p-4">
                <p className="text-xs text-[var(--ac-text-muted)]">{label}</p>
                <p className="mt-2 text-2xl font-semibold tabular-nums">{Number(count).toLocaleString("pt-BR")}</p>
              </div>
            ))}
          </div>
          {result.summary.critical.length > 0 && (
            <div role="alert" className="admin-panel border border-red-500/50 p-4">
              <p className="font-semibold text-red-400">Atividades críticas para revisão</p>
              {result.summary.critical.map((row) => (
                <p key={row.id} className="mt-2 text-sm">{displayDate.format(new Date(row.at))} · {ACTION_LABELS[row.action] ?? row.action}</p>
              ))}
            </div>
          )}
          {result.summary.repeated.length > 0 && (
            <section className="admin-panel p-4">
              <h3 className="text-sm font-semibold">IPs reincidentes nos últimos 7 dias</h3>
              <div className="mt-3 flex flex-wrap gap-2">
                {result.summary.repeated.map((row) => (
                  <button key={row.ip} type="button" className="admin-btn-secondary"
                    onClick={() => { setIp(row.ip); setDate(""); setSource(""); setSeverity(""); setPage(0); }}>
                    {row.ip} · {row.count.toLocaleString("pt-BR")}
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="block">Data</span>
          <input type="date" className="admin-input" value={date} max={filterDate.format(new Date())}
            onChange={(event) => { setDate(event.target.value); setPage(0); }} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block">Fonte</span>
          <select className="admin-input" value={source} onChange={(event) => { setSource(event.target.value as Source | ""); setPage(0); }}>
            <option value="">Todas</option>
            {Object.entries(SOURCE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block">Gravidade</span>
          <select className="admin-input" value={severity} onChange={(event) => { setSeverity(event.target.value as Severity | ""); setPage(0); }}>
            <option value="">Todas</option>
            {Object.entries(SEVERITY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        {ip && <button type="button" className="admin-btn-secondary" onClick={() => { setIp(""); setPage(0); }}>Limpar IP {ip}</button>}
        {date && <button type="button" className="admin-btn-secondary" onClick={() => { setDate(""); setPage(0); }}>Últimos 7 dias</button>}
        <button type="button" className="admin-btn-secondary" onClick={() => setRefresh((value) => value + 1)}>Atualizar</button>
      </div>

      <p className="text-xs text-[var(--ac-text-muted)]">
        {date ? "Dia selecionado" : "Últimos 7 dias"} · Horário de Brasília · Registros conforme a retenção de cada fonte
      </p>

      {error && <p role="alert">Não foi possível carregar a auditoria. Use Atualizar para tentar novamente.</p>}
      {!error && !result && <p role="status">Carregando eventos de segurança…</p>}
      {result && (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            {Object.entries(result.sources).map(([key, state]) => (
              <span key={key} className="rounded border border-[var(--ac-border)] px-2 py-1">{SOURCE_LABELS[key as Source] ?? key} · {state === "ok" ? "Disponível" : state === "partial" ? "Histórico parcial" : "Indisponível"}</span>
            ))}
          </div>
          {result.cloudflareUpdatedAt && <p className="text-xs text-[var(--ac-text-muted)]">Cloudflare atualizado em {displayDate.format(new Date(result.cloudflareUpdatedAt))}</p>}
          <p className="text-sm text-[var(--ac-text-muted)]">{result.total.toLocaleString("pt-BR")} eventos no filtro · Uma atividade pode gerar registros em várias fontes. Ações concluídas incluem acessos legítimos e mudanças confirmadas.</p>
          {result.rows.length > 0 ? (
            <div className="admin-panel overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Eventos de segurança</caption>
                <thead className="text-[var(--ac-text-muted)]">
                  <tr>{["Data e hora", "Evento", "Gravidade", "Resultado", "Fonte", "IP / País", "Rota", "HTTP"].map((column) => (
                    <th key={column} scope="col" className="px-3 py-2 font-medium">{column}</th>
                  ))}</tr>
                </thead>
                <tbody className="divide-y divide-[var(--ac-border)]">
                  {result.rows.map((row) => (
                    <tr key={row.id}>
                      <td className="px-3 py-3 whitespace-nowrap"><time dateTime={row.at}>{displayDate.format(new Date(row.at))}</time></td>
                      <td className="px-3 py-3">{ACTION_LABELS[row.action] ?? row.action}</td>
                      <td className={`px-3 py-3 ${row.severity === "critical" ? "text-red-400 font-semibold" : row.severity === "high" ? "text-amber-400" : ""}`}>{row.severity ? SEVERITY_LABELS[row.severity] : "—"}</td>
                      <td className="px-3 py-3">{row.outcome ? OUTCOME_LABELS[row.outcome] : "—"}</td>
                      <td className="px-3 py-3">{SOURCE_LABELS[row.source]}</td>
                      <td className="admin-mono px-3 py-3">{row.ip ? <button type="button" className="underline" onClick={() => { setIp(row.ip!); setPage(0); }}>{row.ip}</button> : "—"}<div className="text-xs text-[var(--ac-text-muted)]">{row.country ?? "País indisponível"}</div></td>
                      <td className="admin-mono min-w-40 break-all px-3 py-3">{[row.method, row.route].filter(Boolean).join(" ") || "—"}</td>
                      <td className="admin-mono px-3 py-3">{row.status ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : Object.values(result.sources).includes("ok") && (
            <p className="admin-panel p-4" role="status">Nenhum evento encontrado nos registros disponíveis para este filtro.</p>
          )}
          {(page > 0 || result.truncated) && (
            <div className="flex items-center justify-between">
              <button type="button" className="admin-btn-secondary" disabled={page === 0} onClick={() => setPage((value) => value - 1)}>Anterior</button>
              <span className="text-sm">Página {page + 1}</span>
              <button type="button" className="admin-btn-secondary" disabled={!result.truncated} onClick={() => setPage((value) => value + 1)}>Próxima</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
