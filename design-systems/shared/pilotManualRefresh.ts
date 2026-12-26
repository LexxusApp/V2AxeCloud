export const PILOT_ASSET_FAILURE_EVENT = 'axecloud:pilot-asset-failure';

declare global {
  interface Window { __axePilotAssetFailure?: boolean }
}

export function hasPilotAssetFailure(): boolean {
  return typeof window !== 'undefined' && window.__axePilotAssetFailure === true;
}

/** Report a failed bundle without navigating away from the current document. */
export function notifyPilotAssetFailure(): void {
  if (typeof window === 'undefined') return;
  window.__axePilotAssetFailure = true;
  window.dispatchEvent(new Event(PILOT_ASSET_FAILURE_EVENT));
}

export function clearPilotAssetFailure(): void {
  if (typeof window !== 'undefined') window.__axePilotAssetFailure = false;
}
