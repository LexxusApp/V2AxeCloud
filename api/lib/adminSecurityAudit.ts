import { open, readFile, stat } from "node:fs/promises";
import { isIP } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { SupabaseClient } from "@supabase/supabase-js";
import geoip from "geoip-lite";

const LOG_FILE = "axecloud-admin-security.log";
const MAX_LOG_BYTES = 4 * 1024 * 1024;
const HISTORY_FILES = 7;
const ROW_LIMIT = 250;
const DAY_MS = 86_400_000;
const BRASILIA_OFFSET_MS = 3 * 3_600_000;
const unzip = promisify(gunzip);

export const SECURITY_AUDIT_ACTIONS = ["auth.unauthorized_attempt", "auth.login_failed", "auth.login_success"];
export const SECURITY_AUDIT_PATTERN = "security.%";
export const SECURITY_ACCESS_ACTIONS = [
  "account.password-reset-requested", "account.password-reset-completed", "account.email-changed",
  "account.password-changed", "filho.password.reset_completed", "filho.password.set_via_link",
  "tenant.password-reset", "tenant.role-set",
];
export const SECURITY_SOURCES = ["nginx", "app", "web", "auth", "ssh", "fail2ban", "configuration", "cloudflare", "cloudflare_config"];
type Outcome = "blocked" | "success" | "response";
type Severity = "info" | "medium" | "high" | "critical";

type SecurityRow = {
  id: string;
  at: string;
  source: string;
  action: string;
  ip: string | null;
  route: string | null;
  method: string | null;
  status: number | null;
  country?: string | null;
  outcome?: Outcome;
  severity?: Severity;
};

function safeIp(value: unknown) {
  return typeof value === "string" && isIP(value) ? value : null;
}

function safeRoute(value: unknown) {
  return typeof value === "string" && value.startsWith("/") ? value.split("?")[0].slice(0, 240) : null;
}

function safeMethod(value: unknown) {
  return typeof value === "string" && /^[A-Z]{3,12}$/.test(value) ? value : null;
}

export function securityAuditRange(date: unknown, now = Date.now()) {
  if (date != null && date !== "" && (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date))) return null;
  const today = new Date(now - BRASILIA_OFFSET_MS).toISOString().slice(0, 10);
  const dateString = typeof date === "string" && date ? date : today;
  const midnight = Date.parse(`${dateString}T00:00:00-03:00`);
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== dateString || dateString > today) return null;
  return { from: date ? midnight : midnight - 6 * DAY_MS, to: midnight + DAY_MS };
}

export async function readNginxSecurityAudit(from: number, to: number, directory = "/var/log/nginx") {
  const rows = new Map<string, SecurityRow>();
  let readable = 0;
  let incomplete = false;
  for (let index = 0; index <= HISTORY_FILES; index++) {
    const suffix = index === 0 ? "" : index === 1 ? ".1" : `.${index}.gz`;
    try {
      const handle = await open(join(directory, LOG_FILE + suffix), "r");
      let bytes: Buffer;
      try {
        const size = (await handle.stat()).size;
        if (size > MAX_LOG_BYTES) {
          incomplete = true;
          continue;
        }
        const buffer = Buffer.alloc(size);
        const { bytesRead } = await handle.read(buffer, 0, size, 0);
        bytes = buffer.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
      const data = suffix.endsWith(".gz") ? await unzip(bytes, { maxOutputLength: MAX_LOG_BYTES }) : bytes;
      readable++;
      for (const line of data.toString("utf8").split("\n")) {
        if (!line) continue;
        let entry;
        try {
          entry = JSON.parse(line);
        } catch {
          continue; // Nginx may be appending the final line while we read.
        }
        if (![200, 401, 403, 429].includes(entry?.status)) continue;
        const at = Date.parse(entry.at);
        if (!Number.isFinite(at) || at < from || at >= to) continue;
        const route = safeRoute(entry.path);
        if (!route || !/^\/api\/admin(?:-console)?(?:\/|$)/i.test(route)) continue;
        if (entry.status === 200 && (route !== "/api/admin-console/session" || entry.authorization_present !== true)) continue;
        if (typeof entry.request_id !== "string" || !/^[a-f0-9]{32}$/i.test(entry.request_id)) continue;
        const id = `nginx:${entry.request_id}`;
        rows.set(id, {
          id,
          at: new Date(at).toISOString(),
          source: "nginx",
          action: entry.status === 200 ? "nginx.admin_session_verified" :
            entry.status === 401 && entry.authorization_present === false ? "nginx.missing_authorization" : "nginx.denied_request",
          ip: safeIp(entry.client_ip),
          route,
          method: safeMethod(entry.method),
          status: entry.status,
        });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") incomplete = true;
    }
  }
  return { rows: [...rows.values()], availability: readable === 0 ? "unavailable" : incomplete ? "partial" : "ok" };
}

const SNAPSHOT = "/var/lib/axecloud-security-audit/events.json";
const COLLECTOR_SOURCES = ["web", "auth", "ssh", "fail2ban", "configuration", "cloudflare", "cloudflare_config"];

async function readCollector() {
  try {
    if ((await stat(SNAPSHOT)).size > 64 * 1024 * 1024) throw new Error("Snapshot too large");
    const snapshot = JSON.parse(await readFile(SNAPSHOT, "utf8")) as {
      rows: SecurityRow[];
      sources: Record<string, string>;
      updatedAt: string;
      cloudflareUpdatedAt?: string;
    };
    if (!Array.isArray(snapshot.rows)) throw new Error("Invalid snapshot");
    if (Date.now() - Date.parse(snapshot.updatedAt) > 15 * 60_000) {
      for (const source of COLLECTOR_SOURCES) {
        if (snapshot.sources[source] === "ok") snapshot.sources[source] = "partial";
      }
    }
    return snapshot;
  } catch {
    return { rows: [], sources: Object.fromEntries(COLLECTOR_SOURCES.map((source) => [source, "unavailable"])), updatedAt: undefined, cloudflareUpdatedAt: undefined };
  }
}

export async function handleSecurityAudit(sb: SupabaseClient, range: { from: number; to: number }, source: unknown, options: { severity?: string; ip?: string; page?: number } = {}) {
  const now = Date.now();
  const from = Math.min(range.from, now - 7 * DAY_MS);
  const to = Math.max(range.to, now);
  const [nginx, app, access, collector] = await Promise.all([
    readNginxSecurityAudit(from, to),
    sb.from("audit_logs")
      .select("id, created_at, action, status, ip, details")
      .or(`action.in.(${SECURITY_AUDIT_ACTIONS.join(",")}),action.like.${SECURITY_AUDIT_PATTERN}`)
      .gte("created_at", new Date(from).toISOString())
      .lt("created_at", new Date(to).toISOString())
      .order("created_at", { ascending: false })
      .limit(1000),
    sb.from("access_logs").select("id,created_at,event_type,ip,country")
      .in("event_type", SECURITY_ACCESS_ACTIONS)
      .gte("created_at", new Date(from).toISOString())
      .lt("created_at", new Date(to).toISOString())
      .order("created_at", { ascending: false })
      .limit(1000),
    readCollector(),
  ]);

  if (app?.error) console.warn("[admin-security-audit]", app.error.code);
  const appRows: SecurityRow[] = (app?.data ?? []).map((row) => ({
    id: `app:${row.id}`,
    at: new Date(row.created_at).toISOString(),
    source: "app",
    action: row.action === "auth.unauthorized_attempt" && row.details?.reason === "invalid_session" ? "auth.invalid_session" : row.action,
    ip: safeIp(row.ip),
    route: safeRoute(row.details?.path),
    method: safeMethod(row.details?.method),
    status: row.action === "auth.unauthorized_attempt"
      ? row.details?.reason === "forbidden_not_global_admin" ? 403 : 401
      : null,
    outcome: row.status === "failed" ? "blocked" : "success",
    severity: row.action === "security.unauthorized_account_contained" || row.action === "security.unverified_directory_claim_revoked"
      ? "critical" : row.action === "auth.unauthorized_attempt" || row.action === "security.cross_tenant_denied" ? "high" : row.status === "failed" ? "medium" : "info",
  }));
  const accessRows: SecurityRow[] = (access.data ?? []).map((row) => ({
    id: `access:${row.id}`, at: new Date(row.created_at).toISOString(), source: "app",
    action: row.event_type, ip: safeIp(row.ip), country: typeof row.country === "string" ? row.country.slice(0, 80) : null,
    route: null, method: null, status: null, outcome: "success", severity: "high",
  }));
  const all = [...nginx.rows.map((row): SecurityRow => ({ ...row, outcome: row.status === 200 ? "success" : "blocked", severity: row.status === 200 ? "info" : row.status === 403 ? "high" : "medium" })), ...appRows, ...accessRows, ...collector.rows]
    .filter((row) => Number.isFinite(Date.parse(row.at)));
  const unique = [...new Map(all.map((row) => [row.id, row])).values()];
  const countries = new Map<string, string>();
  for (const row of unique) {
    if (row.ip && row.country) countries.set(row.ip, row.country);
  }
  for (const row of unique) {
    if (!row.ip || row.country) continue;
    if (!countries.has(row.ip)) {
      try {
        const country = geoip.lookup(row.ip)?.country;
        countries.set(row.ip, country || "");
      } catch {
        countries.set(row.ip, "");
      }
    }
    row.country = countries.get(row.ip) || null;
  }
  const selected = unique.filter((row) => (!source || row.source === source) && (!options.ip || row.ip === options.ip)
    && (!options.severity || row.severity === options.severity) && Date.parse(row.at) >= range.from && Date.parse(row.at) < range.to)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id));
  const recent = unique.filter((row) => Date.parse(row.at) >= now - 7 * DAY_MS);
  const summarize = (rows: SecurityRow[]) => ({
    total: rows.length, blocked: rows.filter((row) => row.outcome === "blocked").length,
    success: rows.filter((row) => row.outcome === "success").length, critical: rows.filter((row) => row.severity === "critical").length,
  });
  const byIp = new Map<string, number>();
  for (const row of recent) {
    if (row.ip && row.outcome === "blocked") byIp.set(row.ip, (byIp.get(row.ip) ?? 0) + 1);
  }
  const repeated = [...byIp].filter(([, count]) => count > 1).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([ip, count]) => ({ ip, count }));
  const critical = unique.filter((row) => row.severity === "critical" && (Date.parse(row.at) >= now - 7 * DAY_MS || (Date.parse(row.at) >= range.from && Date.parse(row.at) < range.to)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 10);
  const page = options.page ?? 0;
  return {
    rows: selected.slice(page * ROW_LIMIT, (page + 1) * ROW_LIMIT), total: selected.length, page,
    truncated: selected.length > (page + 1) * ROW_LIMIT,
    sources: { ...collector.sources, nginx: nginx.availability, app: app.error || access.error ? "unavailable" : (app.data?.length === 1000 || access.data?.length === 1000) ? "partial" : "ok" },
    updatedAt: collector.updatedAt, cloudflareUpdatedAt: collector.cloudflareUpdatedAt,
    summary: { day: summarize(recent.filter((row) => Date.parse(row.at) >= now - DAY_MS)), week: summarize(recent), repeated, critical },
  };
}
