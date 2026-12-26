import { supabase } from './supabase';
import { clearCachedTenantIdForUser } from './tenantCache';
let ending: Promise<void> | undefined;
function currentUserId(): string | undefined {
  try { return JSON.parse(localStorage.getItem('axecloud-auth-token') || 'null')?.user?.id; } catch { return undefined; }
}
export function revokedTokenUserId(token: string | null): string | undefined {
  try { return JSON.parse(atob(String(token || '').replace(/^Bearer\s+/i, '').split('.')[1].replace(/-/g,'+').replace(/_/g,'/')))?.sub; }
  catch { return undefined; }
}
/** Clear only this browser's removed-member session; never bump the system version. */
export function endRevokedMemberSession(expectedUserId?: string): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (expectedUserId && currentUserId() && expectedUserId !== currentUserId()) return Promise.resolve();
  if (ending) return ending;
  const revokedUserId = expectedUserId || currentUserId();
  window.dispatchEvent(new Event('axecloud:member-access-revoked'));
  ending = (async () => {
    try {
      await Promise.race([
        Promise.allSettled([
          fetch('/api/pilot/signout', { method: 'POST', credentials: 'same-origin' }),
          supabase.auth.signOut({ scope: 'local' }),
        ]),
        new Promise(resolve => setTimeout(resolve, 2000)),
      ]);
    } finally {
      if (revokedUserId && currentUserId() && currentUserId() !== revokedUserId) return;
      try {
        localStorage.removeItem('axecloud-auth-token');
        if (revokedUserId) clearCachedTenantIdForUser(revokedUserId);
      } catch { /* restricted storage */ }
      window.location.replace('/entrar?acesso=encerrado');
    }
  })();
  return ending;
}
