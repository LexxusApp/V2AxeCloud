import { useEffect, useState } from "react";
import { apiJson } from "@/lib/api";

type Source = "nginx" | "app";
type Availability = "ok" | "unavailable" | "partial";
type SecurityEvent = {
  id: string;
  at: string;
  source: Source;
  action: string;
  ip: string | null;
  route: string | null;
  method: string | null;
  status: number | null;
};
type SecurityAudit = {
  rows: SecurityEvent[];
  truncated: boolean;
  sources: Partial<Record<Source, Availability>>;
};

const SOURCE_LABELS = { nginx: "Nginx", app: "Aplicação" };
const ACTION_LABELS: Record<string, string> = {
  "nginx.missing_authorization": "Requisição sem autorização",
  "nginx.denied_request": "Requisição recusada",
  "auth.unauthorized_attempt": "Acesso administrativo negado",
  "auth.login_failed": "Falha de login",
  "security.unauthorized_account_contained": "Conta irregular restringida",
  "security.unverified_directory_claim_revoked": "Vínculo de diretório revogado",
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
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<SecurityAudit | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError(false);
    const params = new URLSearchParams();
    if (date) params.set("date", date);
    if (source) params.set("source", source);
    apiJson<SecurityAudit>(`/api/admin-console/security-audit?${params}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [date, source, refresh]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="block">Data</span>
          <input type="date" className="admin-input" value={date} max={filterDate.format(new Date())}
            onChange={(event) => setDate(event.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block">Fonte</span>
          <select className="admin-input" value={source} onChange={(event) => setSource(event.target.value as Source | "")}>
            <option value="">Todas</option>
            <option value="nginx">Nginx</option>
            <option value="app">Aplicação</option>
          </select>
        </label>
        {date && <button type="button" className="admin-btn-secondary" onClick={() => setDate("")}>Últimos 7 dias</button>}
        <button type="button" className="admin-btn-secondary" onClick={() => setRefresh((value) => value + 1)}>Atualizar</button>
      </div>

      <p className="text-xs text-[var(--ac-text-muted)]">
        {date ? "Dia selecionado" : "Últimos 7 dias"} · Horário de Brasília · Nginx conforme a retenção do servidor
      </p>

      {error && <p role="alert">Não foi possível carregar a auditoria. Use Atualizar para tentar novamente.</p>}
      {!error && !result && <p role="status">Carregando eventos de segurança…</p>}
      {result && (
        <>
          {result.sources.nginx === "unavailable" && <p role="status">O log de segurança do Nginx está indisponível.</p>}
          {result.sources.nginx === "partial" && <p role="status">Parte do histórico do Nginx está indisponível.</p>}
          {result.sources.app === "unavailable" && <p role="status">A auditoria da aplicação está indisponível.</p>}
          {result.truncated && <p role="status">Exibindo os 250 registros mais recentes. Filtre por data ou fonte para refinar a busca.</p>}
          {result.rows.length > 0 ? (
            <div className="admin-panel overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Eventos de segurança</caption>
                <thead className="text-[var(--ac-text-muted)]">
                  <tr>{["Data e hora", "Evento", "Fonte", "IP", "Rota", "HTTP"].map((column) => (
                    <th key={column} scope="col" className="px-3 py-2 font-medium">{column}</th>
                  ))}</tr>
                </thead>
                <tbody className="divide-y divide-[var(--ac-border)]">
                  {result.rows.map((row) => (
                    <tr key={row.id}>
                      <td className="px-3 py-3 whitespace-nowrap"><time dateTime={row.at}>{displayDate.format(new Date(row.at))}</time></td>
                      <td className="px-3 py-3">{ACTION_LABELS[row.action] ?? row.action}</td>
                      <td className="px-3 py-3">{SOURCE_LABELS[row.source]}</td>
                      <td className="admin-mono px-3 py-3">{row.ip ?? "—"}</td>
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
        </>
      )}
    </div>
  );
}
