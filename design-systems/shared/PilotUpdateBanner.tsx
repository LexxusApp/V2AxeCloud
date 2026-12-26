import { PILOT_ASSET_FAILURE_EVENT, hasPilotAssetFailure } from './pilotManualRefresh';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import './pilot-update.css';

type PilotVersion = {
  buildId?: string;
};

type Props = {
  buildId: string;
  versionUrl: string;
};

const CHECK_INTERVAL_MS = 45_000;

export default function PilotUpdateBanner({ buildId, versionUrl }: Props) {
  const [remoteBuildId, setRemoteBuildId] = useState('');
  const [applying, setApplying] = useState(false);
  const [assetFailure, setAssetFailure] = useState(hasPilotAssetFailure);
  const notice = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = notice.current;
    const header = element?.previousElementSibling;
    if (!element || !(header instanceof HTMLElement)) return;
    const position = () => element.style.setProperty('--pilot-update-top', header.getBoundingClientRect().height + 'px');
    position();
    const observer = new ResizeObserver(position);
    observer.observe(header);
    return () => observer.disconnect();
  }, [remoteBuildId, assetFailure]);
  useEffect(() => {
    const report = () => setAssetFailure(true);
    window.addEventListener(PILOT_ASSET_FAILURE_EVENT, report);
    return () => window.removeEventListener(PILOT_ASSET_FAILURE_EVENT, report);
  }, []);
  const checking = useRef(false);

  const checkVersion = useCallback(async () => {
    if (checking.current) return;
    checking.current = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    try {
      const target = new URL(versionUrl, window.location.origin);
      target.searchParams.set('check', Date.now().toString(36));
      const response = await fetch(target, {
        cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return;
      const payload = await response.json() as PilotVersion;
      const candidate = String(payload.buildId || '').trim();
      if (!candidate || candidate === buildId) {
        setRemoteBuildId('');
        return;
      }
      setRemoteBuildId(candidate);
    } catch {
      // Sem conexão: o sistema atual continua disponível e tenta novamente depois.
    } finally {
      window.clearTimeout(timeout);
      checking.current = false;
    }
  }, [buildId, versionUrl]);

  useEffect(() => {
    void checkVersion();
    const interval = window.setInterval(() => void checkVersion(), CHECK_INTERVAL_MS);
    const onFocus = () => void checkVersion();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void checkVersion();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkVersion]);

  if (!remoteBuildId && !assetFailure) return null;

  const apply = () => {
    if (applying) return;
    setApplying(true);
    // O HTML já usa no-store e os bundles têm hash. Não bloqueie a navegação
    // em autenticação/rede nem limpe o cache de outras abas.
    const target = new URL(window.location.href);
    target.searchParams.set('__axe_pilot_build', remoteBuildId || buildId);
    target.searchParams.set('__axe_refresh', Date.now().toString(36));
    window.location.replace(`${target.pathname}${target.search}${target.hash}`);
  };

  return (
    <aside ref={notice} className="pilot-update" role="status" aria-live="polite" aria-label="Atualização do AxéCloud disponível">
      <RefreshCw className={applying ? 'pilot-update-spinning' : ''} aria-hidden />
      <p><strong>{assetFailure ? 'Atualize para carregar esta área.' : 'Nova atualização disponível'}</strong><span>Salve suas alterações antes de atualizar.</span></p>
      <button type="button" className="pilot-update-action" onClick={apply} disabled={applying} aria-busy={applying} title="Carregar a nova versão do sistema. Salve suas alterações antes de atualizar.">
        {applying ? 'Atualizando…' : 'Atualizar Sistema'}
      </button>
    </aside>
  );
}
