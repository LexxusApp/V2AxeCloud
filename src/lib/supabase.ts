/// <reference types="vite/client" />
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getRuntimeSupabaseAnonKey, getRuntimeSupabaseUrl } from './runtimeConfig';
import { installRealtimePageLifecycle } from './realtimePageLifecycle';

// --- Supabase React StrictMode Lock Warning/Error Mitigation ---
// React StrictMode double-mounts components in development, causing Supabase GoTrue to
// attempt concurrent lock acquisitions. This inherently triggers benign timeout and steal logs.
// See: https://github.com/supabase/supabase-js/issues/873
const originalWarn = console.warn;
const originalError = console.error;

console.warn = (...args) => {
  const msg = typeof args[0] === 'string' ? args[0] : '';
  if (
    msg &&
    (msg.includes('Lock') || msg.includes('lock')) &&
    (msg.includes('stole it') || msg.includes('acquisition timed out') || msg.includes('was not released within'))
  ) {
    return;
  }
  // Recharts antes do ResizeObserver (stack aponta para este arquivo por causa do patch)
  if (msg && msg.includes('width(-1) and height(-1) of chart')) {
    return;
  }
  // Falha benigna ao fechar Realtime antes do handshake (StrictMode / troca de rota / BFCache)
  if (
    msg &&
    (msg.includes('Back-Forward Cache') ||
      (msg.includes('WebSocket connection to') &&
        (msg.includes('supabase.co') || msg.includes('supabase.axecloud.com.br')) &&
        (msg.includes('failed') || msg.includes('closed before the connection is established'))))
  ) {
    return;
  }
  originalWarn(...args);
};

console.error = (...args) => {
  const msg = typeof args[0] === 'string' ? args[0] : '';
  if (
    msg &&
    (msg.includes('Lock') || msg.includes('lock')) &&
    (msg.includes('stole it') || msg.includes('acquisition timed out') || msg.includes('steal'))
  ) {
    return;
  }
  if (
    msg &&
    (msg.includes('Back-Forward Cache') ||
      (msg.includes('WebSocket connection to') &&
        (msg.includes('supabase.co') || msg.includes('supabase.axecloud.com.br')) &&
        (msg.includes('failed') || msg.includes('closed before the connection is established'))))
  ) {
    return;
  }
  // Allow GoTrue's unhandled rejection to be swallowed if it's the specific lock error
  if (args[0] && (args[0] as { isAcquireTimeout?: boolean }).isAcquireTimeout) {
    return;
  }
  const errMsg = String(
    typeof args[0] === 'string'
      ? args[0]
      : (args[0] as { message?: string })?.message || '',
  ).toLowerCase();
  if (
    errMsg.includes('invalid refresh token') ||
    errMsg.includes('refresh token not found') ||
    (errMsg.includes('authapierror') && errMsg.includes('refresh'))
  ) {
    return;
  }
  originalError(...args);
};
// ----------------------------------------------------------------

const supabaseUrl = getRuntimeSupabaseUrl();
const supabaseAnonKey = getRuntimeSupabaseAnonKey();

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn('Supabase credentials missing. Verifique .env ou __AXECLOUD_RUNTIME__ no servidor.');
}

const nativeFetch = globalThis.fetch.bind(globalThis);
const SESSION_EXPIRED_EVENT = 'axecloud:session-expired';

function isJwtExpiredMessage(value: unknown): boolean {
  const msg = String((value as { message?: string })?.message || value || '').toLowerCase();
  return msg.includes('jwt') && msg.includes('expir');
}

const AUTH_STORAGE_KEY = 'axecloud-auth-token';

/** Remove storage órfão antes do GoTrue tentar refresh com token inválido/ausente. */
function sanitizeAuthStorageBeforeInit(): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const access = parsed?.access_token;
    if (typeof access === 'string') {
      try {
        const payload = access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        const decoded = JSON.parse(atob(payload)) as { iss?: string; ref?: string };
        // Only discard legacy Cloud session if token points to legacy cloud host.
        // Never discard active sessions connecting to AxeCloud instance.
        const isFromLegacyCloud =
          decoded?.iss === 'https://vlaojhfwhqmwudqsumpi.supabase.co/auth/v1' ||
          (typeof decoded?.iss === 'string' && decoded.iss.includes('vlaojhfwhqmwudqsumpi.supabase.co'));
        if (isFromLegacyCloud) {
          localStorage.removeItem(AUTH_STORAGE_KEY);
          return;
        }
      } catch {
        // Leave validation of malformed or unknown tokens to Supabase Auth.
      }
    }
    const refresh =
      parsed?.refresh_token ??
      (parsed?.currentSession as { refresh_token?: string } | undefined)?.refresh_token ??
      (parsed?.session as { refresh_token?: string } | undefined)?.refresh_token;
    if (typeof refresh !== 'string' || !refresh.trim()) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  }
}

sanitizeAuthStorageBeforeInit();

/** Só força logout global em erros de refresh claramente fatais — rede/lock não podem apagar sessão. */
export function isRefreshFailureFatal(value: unknown): boolean {
  if (isJwtExpiredMessage(value)) return true;
  const msg = String((value as { message?: string })?.message || value || '').toLowerCase();
  const code = String((value as { code?: string })?.code || '').toLowerCase();
  if (msg.includes('invalid_grant')) return true;
  if (msg.includes('invalid refresh')) return true;
  if (msg.includes('refresh token not found')) return true;
  if (msg.includes('session not found')) return true;
  if (code === 'bad_jwt' || code === 'invalid_jwt') return true;
  return false;
}

function emitSessionExpired(reason: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT, { detail: { reason } }));
}

/** Dispara fluxo global de sessão expirada (tela de re-login em App.tsx). */
export function notifySessionExpired(reason: string): void {
  emitSessionExpired(reason);
}

/** Limpa sessão local sem chamar a API (útil em /login com refresh token revogado). */
export async function purgeLocalAuthSession(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  }
}

/** Rotas onde 401 indica sessão inválida e vale tentar refresh (não inclui /token para evitar recursão no fetch). */
function isSupabaseRecoverable401(urlStr: string): boolean {
  if (!supabaseUrl || !urlStr.includes(new URL(supabaseUrl).hostname)) return false;
  return (
    urlStr.includes('/rest/v1/') ||
    urlStr.includes('/storage/v1/')
  );
}

/**
 * Fetch resiliente: em 401 tenta refresh da sessão uma vez e refaz o request.
 * Nunca força logout destrutivo da aplicação inteira por erro de rota pontual.
 */
function createResilientFetch(getClient: () => SupabaseClient): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let response: Response;
    try {
      response = await nativeFetch(input, init);
    } catch (err) {
      // Falha de rede / abort — repassa; App pode mostrar estado offline
      throw err;
    }

    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    // Auth handles invalid refresh tokens itself. Calling signOut here would re-enter its lock.
    if (urlStr?.includes('/auth/v1/')) return response;

    if (response.status !== 401) return response;

    if (!isSupabaseRecoverable401(urlStr)) return response;

    const supabase = getClient();

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return response;

      const { error: refreshErr } = await supabase.auth.refreshSession();
      if (refreshErr) return response;

      response = await nativeFetch(input, init);
    } catch {
      /* não desloga globalmente em erro de fetch */
    }

    return response;
  };
}

const globalForSupabase = globalThis as unknown as { __AXECLOUD_SUPABASE__?: SupabaseClient };

/**
 * Lock resiliente para o GoTrue do Supabase.
 *
 * Default do supabase-js usa `navigator.locks.request(name, { mode: 'exclusive' }, fn)`.
 * Em alguns navegadores (Brave/Chrome) a lock fica órfã quando uma aba é fechada no
 * meio de um `getSession`/`refreshSession`, e a próxima aba esperaria indefinidamente,
 * causando "tela de loading eterna" ao reabrir o app.
 *
 * Usamos 10s para garantir margem suficiente a dispositivos móveis e abas em segundo plano
 * sem abortar prematuramente durante a reconexão.
 */
const SUPABASE_LOCK_TIMEOUT_MS = 10000;

async function resilientLock<R>(
  name: string,
  acquireTimeout: number,
  fn: () => Promise<R>
): Promise<R> {
  if (typeof navigator === 'undefined' || !navigator.locks) {
    return fn();
  }
  const timeoutMs = Math.min(
    SUPABASE_LOCK_TIMEOUT_MS,
    acquireTimeout > 0 ? acquireTimeout : SUPABASE_LOCK_TIMEOUT_MS
  );
  const controller = new AbortController();
  let lockAcquired = false;
  const timer = setTimeout(() => {
    try {
      controller.abort();
    } catch {
      /* noop */
    }
  }, timeoutMs);
  try {
    return await navigator.locks.request(
      name,
      { mode: 'exclusive', signal: controller.signal },
      async () => {
        lockAcquired = true;
        clearTimeout(timer);
        return await fn();
      }
    );
  } catch (err: any) {
    clearTimeout(timer);
    // WebViews podem expor navigator.locks, mas rejeitar a opção `signal`.
    // Só fazemos fallback se a callback ainda não começou, evitando executar `fn` duas vezes.
    if (
      !lockAcquired &&
      (err?.name === 'AbortError' ||
        err?.name === 'NotSupportedError' ||
        err?.name === 'SecurityError' ||
        err?.name === 'InvalidStateError' ||
        err instanceof TypeError)
    ) {
      return fn();
    }
    throw err;
  }
}

function createAxecloudSupabaseClient(): SupabaseClient {
  return createClient(
    supabaseUrl || 'https://placeholder.supabase.co',
    supabaseAnonKey || 'placeholder-key',
    {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        storageKey: AUTH_STORAGE_KEY,
        storage: typeof window !== 'undefined' ? window.localStorage : undefined,
        // Lock resiliente para evitar travamento eterno quando uma aba anterior
        // morreu segurando a lock (`navigator.locks` órfão).
        lock: resilientLock,
      } as any,
      global: {
        fetch: createResilientFetch(() => supabase),
      },
    }
  );
}

export const supabase: SupabaseClient =
  globalForSupabase.__AXECLOUD_SUPABASE__ ?? createAxecloudSupabaseClient();

if (typeof globalThis !== 'undefined') {
  globalForSupabase.__AXECLOUD_SUPABASE__ = supabase;
}

if (typeof window !== 'undefined') {
  const lifecycleWindow = window as Window & { __axeRealtimeLifecycleCleanup?: () => void };
  lifecycleWindow.__axeRealtimeLifecycleCleanup?.();
  lifecycleWindow.__axeRealtimeLifecycleCleanup = installRealtimePageLifecycle(supabase.realtime, window);
}

/**
 * Ao voltar para a aba em primeiro plano, revalida a sessão com o lock nativo do GoTrue.
 * O GoTrue gerencia o ciclo de visibilidade nativamente (autoRefreshToken: true).
 */
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let lastVisibilityCheckAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      const now = Date.now();
      if (now - lastVisibilityCheckAt > 5000) {
        lastVisibilityCheckAt = now;
        void supabase.auth.getSession().catch(() => {});
      }
    }
  });
}
