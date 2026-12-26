import { supabase } from "./supabase";

const TOKEN_KEY = "axecloud_admin_access_token";

export const API_UNAVAILABLE = "API_UNAVAILABLE";

/**
 * Base da API no browser.
 * Em produção, `/api/...` usa o mesmo host e é roteado pelo Cloudflare Worker.
 * Override: VITE_API_BASE_URL=https://axecloud.com.br (chamada cross-origin direta).
 */
export function resolveApiBaseUrl(): string {
  const fromEnv = String(import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/$/, "");
  if (fromEnv) return fromEnv;
  return "";
}

function apiUrl(path: string): string {
  const base = resolveApiBaseUrl();
  return base ? `${base}${path.startsWith("/") ? path : `/${path}`}` : path;
}

/** Browser fetch falha ou o proxy Vite devolve 502 quando a API (ex. :3000) não está a aceitar ligações. */
export function isApiUnreachable(e: unknown): boolean {
  if (e instanceof TypeError) return true;
  const m = e instanceof Error ? e.message : String(e);
  if (m === API_UNAVAILABLE) return true;
  return /\b(failed to fetch|networkerror|load failed|bad gateway|gateway timeout|the operation was aborted|timeout)\b/i.test(m);
}

export function getAccessToken(): string | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    try {
      const payload = raw.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const decoded = JSON.parse(atob(payload));
      if (decoded?.ref === 'vlaojhfwhqmwudqsumpi' || decoded?.iss?.includes('vlaojhfwhqmwudqsumpi')) {
        localStorage.removeItem(TOKEN_KEY);
        return null;
      }
    } catch {}
    return raw;
  } catch {
    return null;
  }
}

export function setAccessToken(token: string | null) {
  try {
    if (!token) localStorage.removeItem(TOKEN_KEY);
    else localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* ignore */
  }
}

/** Regista login no audit_logs (best-effort; não bloqueia o fluxo). */
export async function postAuthAuditLog(
  payload: {
    action: "auth.login_success" | "auth.login_failed";
    status: "success" | "failed";
    terreiroId?: string | null;
    details?: Record<string, unknown>;
  },
  accessToken?: string | null
): Promise<void> {
  try {
    const headers = new Headers({ "Content-Type": "application/json" });
    const t = accessToken ?? getAccessToken();
    if (t) headers.set("Authorization", `Bearer ${t}`);
    await fetch(apiUrl("/api/auth/audit-log"), {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    /* auditoria não deve impedir login */
  }
}

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const t = getAccessToken();
  if (t) headers.set("Authorization", `Bearer ${t}`);
  if (!headers.has("Content-Type") && init?.body && typeof init.body === "string") {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(apiUrl(path), {
    ...init,
    headers,
    signal: init?.signal ?? AbortSignal.timeout(25_000),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    if (res.status === 401 && !headers.has("X-Retry-Auth")) {
      try {
        if (supabase) {
          const { data: refreshData, error: refreshError } = await supabase.auth.refreshSession();
          if (!refreshError && refreshData.session?.access_token) {
            setAccessToken(refreshData.session.access_token);
            const retryHeaders = new Headers(headers);
            retryHeaders.set("Authorization", `Bearer ${refreshData.session.access_token}`);
            retryHeaders.set("X-Retry-Auth", "1");
            return apiJson<T>(path, { ...init, headers: retryHeaders });
          }
        }
      } catch {
        /* fallback to standard error handling */
      }
    }

    const body = data as { error?: string; debug?: { hint?: string } } | null;
    const rawLower = text.toLowerCase();
    const proxyDown =
      res.status === 502 ||
      res.status === 503 ||
      res.status === 504 ||
      res.status === 521 ||
      (res.status === 500 &&
        (!text ||
          rawLower.includes("econnrefused") ||
          rawLower.includes("proxy error") ||
          rawLower.includes("internal server error")));
    if (proxyDown) {
      throw new Error(API_UNAVAILABLE);
    }
    const err =
      body?.debug?.hint ||
      body?.error ||
      (res.status === 403 ? "Sem permissão para o console administrativo." : null) ||
      res.statusText ||
      "Erro na API";
    throw new Error(err);
  }
  return data as T;
}
