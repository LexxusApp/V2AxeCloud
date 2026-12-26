type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Identity = { userId: string; tenantId: string; profile?: Record<string, any> };
const PREFIX = 'axecloud:permissions-guide:';

export function isPermissionsGuideOwner(session: Identity): boolean {
  return Boolean(session.profile && session.userId && session.tenantId && session.userId === session.tenantId)
    && session.profile?.is_co_admin !== true
    && String(session.profile?.cargo || '').trim().toLowerCase() !== 'co-administrador'
    && String(session.profile?.role || '').toLowerCase() !== 'filho';
}

export function guideKeys(userId: string, tenantId: string) {
  const u = encodeURIComponent(String(userId || '').trim().toLowerCase());
  const t = encodeURIComponent(String(tenantId || '').trim().toLowerCase());
  const scope = `${u}:${t}`;
  return { hidden: `${PREFIX}hidden:v1:${scope}`, seen: `${PREFIX}session:v1:${scope}` };
}

/** The login session stays stable when the access token is renewed. */
export function guideLoginId(session: { access_token?: string; user?: { last_sign_in_at?: string } }): string {
  try {
    const payload = String(session.access_token || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(payload));
    if (typeof claims.session_id === 'string' && claims.session_id.trim()) return claims.session_id;
  } catch { /* Older sessions can use their last sign-in timestamp. */ }
  return session.user?.last_sign_in_at || 'current-browser-session';
}

export function guideIsHidden(storage: Store | undefined, userId: string, tenantId: string): boolean {
  try { return storage?.getItem(guideKeys(userId, tenantId).hidden) === '1'; } catch { return false; }
}

export function shouldOpenPermissionsGuide(storage: Store | undefined, userId: string, tenantId: string, loginId: string): boolean {
  if (!userId || !tenantId || !loginId || guideIsHidden(storage, userId, tenantId)) return false;
  try { return storage?.getItem(guideKeys(userId, tenantId).seen) !== loginId; } catch { return true; }
}

export function rememberGuideSession(storage: Store | undefined, userId: string, tenantId: string, loginId: string): void {
  try { storage?.setItem(guideKeys(userId, tenantId).seen, loginId); } catch { /* Optional browser storage. */ }
}

export function saveGuidePreference(storage: Store | undefined, userId: string, tenantId: string, hidden: boolean): void {
  try {
    const key = guideKeys(userId, tenantId).hidden;
    if (hidden) storage?.setItem(key, '1'); else storage?.removeItem(key);
  } catch { /* The tutorial can still be closed with storage unavailable. */ }
}
