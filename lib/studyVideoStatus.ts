import {isStudyVideoPilot} from './studyVideoPolicy';

export type StudySessionStatus = {enabled: boolean; room: {id: string} | null};

/** A single request at a time; pause polling in the background and refresh on return. */
export function watchStudySession({tenantId, load, onChange, page = document, events = window, intervalMs = 15_000}: {
  tenantId: string; load: (signal: AbortSignal) => Promise<StudySessionStatus>; onChange: (open: boolean | null) => void;
  page?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  events?: Pick<Window, 'addEventListener' | 'removeEventListener'>; intervalMs?: number;
}) {
  if (!isStudyVideoPilot(tenantId)) return () => {};
  let stopped = false, pending = false, timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | undefined;
  const clear = () => {if (timer !== undefined) {clearTimeout(timer); timer = undefined;}};
  const refresh = async () => {
    clear();
    if (stopped || pending || page.visibilityState !== 'visible') return;
    pending = true; controller = new AbortController();
    try {
      const status = await load(controller.signal);
      if (!stopped) onChange(status.enabled === true && Boolean(status.room?.id));
    } catch {if (!stopped) onChange(null);}
    finally {
      pending = false;
      if (!stopped && page.visibilityState === 'visible') timer = setTimeout(() => void refresh(), intervalMs);
    }
  };
  const resume = () => {if (page.visibilityState === 'visible') void refresh(); else clear();};
  page.addEventListener('visibilitychange', resume);
  events.addEventListener('focus', resume); events.addEventListener('online', resume);
  void refresh();
  return () => {
    stopped = true; clear(); controller?.abort();
    page.removeEventListener('visibilitychange', resume);
    events.removeEventListener('focus', resume); events.removeEventListener('online', resume);
  };
}
