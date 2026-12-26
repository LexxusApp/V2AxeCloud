export type RuntimePublicConfig = {
  supabaseUrl: string;
  supabaseAnonKey: string;
  vapidPublicKey: string;
};

declare global {
  interface Window {
    __AXECLOUD_RUNTIME__?: Partial<RuntimePublicConfig>;
  }
}

function fromWindow(): Partial<RuntimePublicConfig> {
  if (typeof window === 'undefined') return {};
  return window.__AXECLOUD_RUNTIME__ ?? {};
}

export function getRuntimeSupabaseUrl(): string {
  const runtime = fromWindow().supabaseUrl?.trim();
  if (runtime) return runtime;
  const envMeta = typeof import.meta !== 'undefined' ? (import.meta as any).env : undefined;
  const fromMeta = envMeta?.VITE_SUPABASE_URL;
  const fromProc = typeof process !== 'undefined' ? process.env?.VITE_SUPABASE_URL : undefined;
  return String(fromMeta || fromProc || '').trim();
}

export function getRuntimeSupabaseAnonKey(): string {
  const runtime = fromWindow().supabaseAnonKey?.trim();
  if (runtime) return runtime;
  const envMeta = typeof import.meta !== 'undefined' ? (import.meta as any).env : undefined;
  const fromMeta = envMeta?.VITE_SUPABASE_ANON_KEY;
  const fromProc = typeof process !== 'undefined' ? process.env?.VITE_SUPABASE_ANON_KEY : undefined;
  return String(fromMeta || fromProc || '').trim();
}

export function getRuntimeVapidPublicKey(): string {
  const runtime = fromWindow().vapidPublicKey?.trim();
  if (runtime) return runtime;
  const envMeta = typeof import.meta !== 'undefined' ? (import.meta as any).env : undefined;
  const fromMeta = envMeta?.VITE_VAPID_PUBLIC_KEY;
  const fromProc = typeof process !== 'undefined' ? process.env?.VITE_VAPID_PUBLIC_KEY : undefined;
  return String(fromMeta || fromProc || '').trim();
}
