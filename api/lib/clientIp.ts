import { isIP } from "node:net";

type RequestLike = {
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
};

function headerValue(headers: RequestLike["headers"], name: string): string {
  const value = headers?.[name];
  return String(Array.isArray(value) ? value[0] : value || "").trim();
}

function normalizeIp(value: string): string {
  const candidate = value.split(",")[0].trim().replace(/^\[|\]$/g, "");
  const unwrapped = candidate.startsWith("::ffff:") ? candidate.slice(7) : candidate;
  return isIP(unwrapped) ? unwrapped : "";
}

/**
 * Retorna IP validado sem confiar em X-Forwarded-For fornecido pelo cliente.
 *
 * O gateway Cloudflare escreve x-axecloud-client-ip a partir do endereço
 * validado na borda; o runtime só confia nesse cabeçalho quando habilitado.
 */
export function resolveClientIp(req: RequestLike): string | null {
  const peer = normalizeIp(String(req.socket?.remoteAddress || ""));
  // The VPS's local Nginx replaces this header with $remote_addr after
  // validating Cloudflare peers. Direct callers cannot assert a forwarded IP.
  if (process.env.TRUST_LOCAL_PROXY_CLIENT_IP === "1" &&
      (peer === "127.0.0.1" || peer === "::1")) {
    const trusted = normalizeIp(headerValue(req.headers, "x-axecloud-client-ip"));
    if (trusted) return trusted;
  }
  if (process.env.TRUST_PROXY_CLIENT_IP === "1") {
    const trusted = normalizeIp(headerValue(req.headers, "x-axecloud-client-ip"));
    if (trusted) return trusted;
  }

  return peer || null;
}
