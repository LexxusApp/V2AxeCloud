import {
  supabase,
} from "./supabase";
import { reportFeatureFailureClient, type ClientFeatureType } from "./telemetryClient";
import { beginAppOperation } from './appOperations';
async function notifyNightOperation(response:Response,method:string,url:string){
  if(typeof window==='undefined'||!response.ok||!['POST','PUT','PATCH','DELETE'].includes(method.toUpperCase()))return;
  const id=response.headers.get('X-Night-Operation');if(!id)return;
  const body=response.headers.get('Content-Type')?.includes('application/json')?await response.clone().json().catch(()=>null):null;
  if(response.headers.get('X-Night-Active')!=='1'&&!body?.nightMode?.queued)return;
  if(!body?.nightMode?.queued&&!/^\/api\/(events$|notices$|push-(?:broadcast|direct)$)/.test(new URL(url,window.location.origin).pathname))return;
  window.dispatchEvent(new CustomEvent('axecloud:night-operation',{detail:{id,queued:body?.nightMode?.queued||0,scheduledAt:body?.nightMode?.scheduledAt}}));
}

async function notifyModuleAccessDenied(response:Response):Promise<void>{
  if(response.status!==403||typeof window==='undefined')return;
  const data=await response.clone().json().catch(()=>null);
  if(!['SUBSCRIPTION_REQUIRED','TENANT_BLOCKED','TENANT_DELETED'].includes(data?.code))return;
  window.dispatchEvent(new CustomEvent('axecloud:module-access-denied',{detail:data}));
}

function classifyFeatureFromUrl(url: string): ClientFeatureType {
  const p = url.toLowerCase();
  if (/upload|foto|photo|gallery|galeria|image/.test(p)) return 'fotos';
  if (/gira|evento|calendar|calendario|rsvp/.test(p)) return 'agenda';
  if (/filho|membro|children|corrente/.test(p)) return 'membros';
  if (/financeiro|mensalidade|transacao|pix|cobranca/.test(p)) return 'financeiro';
  if (/settings|configuracoes|perfil/.test(p)) return 'configuracoes';
  if (/auth|login|senha|recuperar/.test(p)) return 'acesso';
  return 'geral';
}

let inFlightRefreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (inFlightRefreshPromise) return inFlightRefreshPromise;

  inFlightRefreshPromise = (async () => {
    try {
      const { data: refreshed, error } = await supabase.auth.refreshSession();
      if (error) {
        console.warn('[AUTH] refreshSession não obteve novo token:', error.message);
        return null;
      }
      return refreshed?.session?.access_token ?? null;
    } catch (e) {
      console.warn('[AUTH] refreshSession falha de rede/lock:', e);
      return null;
    } finally {
      inFlightRefreshPromise = null;
    }
  })();

  return inFlightRefreshPromise;
}

export async function getAccessToken(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.access_token) {
    const exp = session.expires_at;
    if (exp == null || Number(exp) * 1000 > Date.now() + 30_000) {
      return session.access_token;
    }
  }
  if (!session?.refresh_token) return null;
  return refreshAccessToken();
}

/** Renova sessão antes de rajadas de API (ex.: voltar à aba após idle), deduplicando chamadas concorrentes. */
export async function ensureFreshAccessToken(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.refresh_token) return null;
  const exp = session.expires_at;
  const needsRefresh =
    exp == null || !Number.isFinite(Number(exp)) || Number(exp) * 1000 < Date.now() + 120_000;
  if (needsRefresh) return refreshAccessToken();
  return session.access_token ?? null;
}

export async function authHeaders(extra?: HeadersInit, explicitToken?: string | null): Promise<Headers> {
  const headers = new Headers(extra || undefined);
  const token = explicitToken ?? (await getAccessToken());
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  return headers;
}

/** fetch com Authorization automático quando há sessão Supabase. */
export async function authFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  explicitToken?: string | null,
  transport: typeof fetch = fetch,
): Promise<Response> {
  const method = init.method || (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET');
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const finish = beginAppOperation(method, url);
  try {
    const response=await performAuthenticatedFetch(input, init, explicitToken, transport);
    await notifyNightOperation(response,method,url);
    return response;
  } finally {
    finish();
  }
}

async function performAuthenticatedFetch(
  input: RequestInfo | URL,
  init: RequestInit,
  explicitToken?: string | null,
  transport: typeof fetch = fetch,
): Promise<Response> {
  const headers = await authHeaders(init.headers, explicitToken);
  let response = await transport(input, { ...init, headers });
  await notifyModuleAccessDenied(response);
  if (response.status === 401 && (await response.clone().json().catch(() => null))?.code === 'MEMBER_ACCESS_REVOKED') {
    void import('./revokedMemberSession').then(m => m.endRevokedMemberSession(m.revokedTokenUserId(headers.get('Authorization'))));
    return response;
  }

  const trackFailureIfNeeded = (res: Response) => {
    if (res.status >= 400 && res.status !== 401 && res.status !== 404) {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : "";
      if (
        !urlStr.includes("/telemetry/failure") &&
        !urlStr.includes("/pilot/") &&
        !urlStr.includes("pilot-version")
      ) {
        const method = (init.method || "GET").toUpperCase();
        const contentType = res.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
          res.clone().json().then((json) => {
            if (['SUBSCRIPTION_REQUIRED','TENANT_BLOCKED','TENANT_DELETED'].includes(json?.code)) return;
            const errMsg = json?.error || json?.message || `HTTP ${res.status}`;
            void reportFeatureFailureClient({
              feature: classifyFeatureFromUrl(urlStr),
              action: `${method} ${urlStr}`.slice(0, 120),
              error: errMsg,
              httpStatus: res.status,
              metadata: { method, url: urlStr },
            });
          }).catch(() => {});
        }
      }
    }
  };

  if (response.status !== 401) {
    trackFailureIfNeeded(response);
    return response;
  }

  const hadAuth = headers.has("Authorization");
  if (!hadAuth && !explicitToken) return response;

  const freshToken = await refreshAccessToken();
  if (!freshToken) {
    return response;
  }

  const usedToken = (explicitToken ?? headers.get("Authorization") ?? "")
    .replace(/^Bearer\s+/i, "")
    .trim();
  if (usedToken && freshToken === usedToken) {
    return response;
  }

  const retryHeaders = await authHeaders(init.headers, freshToken);
  response = await transport(input, { ...init, headers: retryHeaders });
  await notifyModuleAccessDenied(response);
  if (response.status === 401 && (await response.clone().json().catch(() => null))?.code === 'MEMBER_ACCESS_REVOKED') {
    void import('./revokedMemberSession').then(m => m.endRevokedMemberSession(m.revokedTokenUserId(retryHeaders.get('Authorization'))));
    return response;
  }
  trackFailureIfNeeded(response);
  return response;
}
