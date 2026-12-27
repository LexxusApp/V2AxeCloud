import { open } from "node:fs/promises";
import { isIP } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { SupabaseClient } from "@supabase/supabase-js";

const LOG_FILE = "axecloud-admin-security.log";
const MAX_LOG_BYTES = 4 * 1024 * 1024;
const HISTORY_FILES = 7;
const ROW_LIMIT = 250;
const DAY_MS = 86_400_000;
const BRASILIA_OFFSET_MS = 3 * 3_600_000;
const unzip = promisify(gunzip);

export const SECURITY_AUDIT_ACTIONS = ["auth.unauthorized_attempt", "auth.login_failed"];
export const SECURITY_AUDIT_PATTERN = "security.%";

type SecurityRow = {
  id: string;
  at: string;
  source: "nginx" | "app";
  action: string;
  ip: string | null;
  route: string | null;
  method: string | null;
  status: number | null;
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
        if (![401, 403, 429].includes(entry?.status)) continue;
        const at = Date.parse(entry.at);
        if (!Number.isFinite(at) || at < from || at >= to) continue;
        const route = safeRoute(entry.path);
        if (!route || !/^\/api\/admin(?:-console)?(?:\/|$)/i.test(route)) continue;
        if (typeof entry.request_id !== "string" || !/^[a-f0-9]{32}$/i.test(entry.request_id)) continue;
        const id = `nginx:${entry.request_id}`;
        rows.set(id, {
          id,
          at: new Date(at).toISOString(),
          source: "nginx",
          action: entry.status === 401 && entry.authorization_present === false ? "nginx.missing_authorization" : "nginx.denied_request",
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

export async function handleSecurityAudit(sb: SupabaseClient, range: { from: number; to: number }, source: unknown) {
  const useNginx = source !== "app";
  const useApp = source !== "nginx";
  const [nginx, app] = await Promise.all([
    useNginx ? readNginxSecurityAudit(range.from, range.to) : null,
    useApp ? sb.from("audit_logs")
      .select("id, created_at, action, status, ip, details")
      .or(`action.in.(${SECURITY_AUDIT_ACTIONS.join(",")}),action.like.${SECURITY_AUDIT_PATTERN}`)
      .gte("created_at", new Date(range.from).toISOString())
      .lt("created_at", new Date(range.to).toISOString())
      .order("created_at", { ascending: false })
      .limit(ROW_LIMIT + 1) : null,
  ]);

  if (app?.error) console.warn("[admin-security-audit]", app.error.code);
  const appRows: SecurityRow[] = (app?.data ?? []).map((row) => ({
    id: `app:${row.id}`,
    at: new Date(row.created_at).toISOString(),
    source: "app",
    action: row.action,
    ip: safeIp(row.ip),
    route: safeRoute(row.details?.path),
    method: safeMethod(row.details?.method),
    status: row.action === "auth.unauthorized_attempt"
      ? row.details?.reason === "forbidden_not_global_admin" ? 403 : 401
      : null,
  }));
  const rows = [...(nginx?.rows ?? []), ...appRows].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  return {
    rows: rows.slice(0, ROW_LIMIT),
    truncated: rows.length > ROW_LIMIT,
    sources: { nginx: nginx?.availability, app: app ? app.error ? "unavailable" : "ok" : undefined },
  };
}
