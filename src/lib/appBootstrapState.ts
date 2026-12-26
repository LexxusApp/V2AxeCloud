export function shouldShowAppBootstrapSpinner(state: {
  hasSession: boolean;
  userRole: 'admin' | 'filho' | null;
  effectiveTenantId: string | null;
  isInitializing: boolean;
  loading: boolean;
  tenantRecoveryFailed: boolean;
  isSessionHydrating: boolean;
  pendingFilhoHydration: boolean;
}): boolean {
  // Member modules must not mount from stale house hints, including during optimistic boot.
  if (state.hasSession && !state.tenantRecoveryFailed && state.pendingFilhoHydration) return true;
  const hasMinProfile = state.hasSession && !!state.userRole &&
    (!!state.effectiveTenantId || state.userRole === 'filho');
  if (state.isInitializing || state.loading) return !hasMinProfile;
  if (!state.hasSession || state.tenantRecoveryFailed) return false;
  return state.isSessionHydrating || !state.userRole ||
    state.pendingFilhoHydration ||
    (!!state.userRole && !state.effectiveTenantId && state.userRole !== 'filho');
}

export type ConfirmedMemberScope = {userId:string;tenantId:string};
export function resolveAppTenantScope({userId,isMember,candidate,confirmed}: {
  userId?:string|null;isMember:boolean;candidate?:string|null;confirmed?:ConfirmedMemberScope|null;
}):string|null {
  const tenant=String(candidate||'').trim();
  if(!tenant)return null;
  if(!isMember)return tenant;
  return userId && confirmed?.userId===userId && confirmed.tenantId===tenant ? tenant : null;
}
