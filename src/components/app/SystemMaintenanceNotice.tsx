import { useEffect, useRef, useState } from 'react';
import { authFetch } from '../../lib/authenticatedFetch';
import { maintenanceNoticeVisible, type MaintenanceNotice } from '../../../lib/maintenanceNotice';
import MaintenanceNoticeBanner from './MaintenanceNoticeBanner';

export default function SystemMaintenanceNotice({ sessionKey }: { sessionKey?: string }) {
  const [snapshot, setSnapshot] = useState<{ notice: MaintenanceNotice | null; offset: number }>({ notice: null, offset: 0 });
  const [now, setNow] = useState(Date.now);
  const strip = useRef<HTMLDivElement>(null);
  const visible = maintenanceNoticeVisible(snapshot.notice, now + snapshot.offset);

  useEffect(() => {
    let alive = true, loading = false;
    let controller: AbortController | null = null;
    setSnapshot({ notice: null, offset: 0 });
    const refresh = async () => {
      if (loading || document.visibilityState === 'hidden' || !navigator.onLine) return;
      loading = true; controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 10_000);
      try {
        const response = await authFetch('/api/system/maintenance-notice', { cache: 'no-store', signal: controller.signal });
        if (response.ok) {
          const data = await response.json();
          const serverNow = Date.parse(data.serverNow);
          if (alive) { setSnapshot({ notice: data.notice || null, offset: Number.isFinite(serverNow) ? serverNow - Date.now() : 0 }); setNow(Date.now()); }
        }
        // A connection failure keeps the previous notice, which still expires locally.
      } catch { /* A system notice never blocks the member's work. */ }
      finally { clearTimeout(timeout); loading = false; }
    };
    const wake = () => { if (alive) { setNow(Date.now()); void refresh(); } };
    void refresh();
    const polling = setInterval(() => void refresh(), 30_000);
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake);
    return () => { alive = false; controller?.abort(); clearInterval(polling); clearInterval(clock); document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake); };
  }, [sessionKey]);

  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    const parent = element.parentElement;
    const header = parent?.querySelector(':scope > header');
    if (!header) return;
    const measure = () => {
      const position = getComputedStyle(header).position;
      const height = position === 'sticky' || position === 'fixed' ? header.getBoundingClientRect().height : 0;
      element.style.setProperty('--maintenance-header-height', `${height}px`);
      parent?.style.setProperty('--maintenance-notice-stack-top', `${height + element.getBoundingClientRect().height}px`);
    };
    measure(); const observer = new ResizeObserver(measure); observer.observe(header); observer.observe(element);
    return () => { observer.disconnect(); parent?.style.removeProperty('--maintenance-notice-stack-top'); };
  }, [visible]);

  if (!visible || !snapshot.notice) return null;
  return <div className="ac-maintenance-strip" ref={strip}><MaintenanceNoticeBanner key={snapshot.notice.revision} notice={snapshot.notice} /></div>;
}
