import {MemberSessionBoundary} from './components/MemberSessionBoundary';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import {registerSW} from 'virtual:pwa-register';
import {EmergencyReloadBeacon} from './components/EmergencyReloadBeacon';
import {PwaUpdateBanner} from './components/PwaUpdateBanner';
import {AppErrorBoundary} from './components/AppErrorBoundary';
import {GoogleAnalytics} from './components/GoogleAnalytics';
import {isCanonicalAppOrigin, redirectToCanonicalOriginIfNeeded} from './lib/canonicalOrigin';
import {hideSeoStaticFallbackAfterHydration} from './lib/seoStaticFallback';
import {escapeAppBundleOnMarketingUrl, isMarketingDocumentPath} from './lib/marketingDocumentGuard';
import {cleanBrowserUrl} from './lib/urlHygiene';
import {signalAppUpdateIfNeeded, startBuildVersionPolling} from './lib/buildVersionPoll';
import {
  attachServiceWorkerUpdateProbes,
  bindPwaApplyUpdate,
  probeServiceWorkerUpdate,
  reconcileStaleAppliedBuild,
} from './lib/pwaUpdate';

import '@fontsource-variable/manrope';
import { initPwaInstallController } from './lib/pwaInstallController';
import AppRouter from './router/AppRouter.tsx';
import './index.css';

let swRegistration: ServiceWorkerRegistration | undefined;

const SW_RESET_KEY = 'axecloud-sw-reset-v109';
const SW_BACKGROUND_PROBE_MS = 3 * 60 * 1000;

const requestAppUpdateCheck = (swHint = false) => {
  void signalAppUpdateIfNeeded({ swHint });
};

function onAppForeground(): void {
  void probeServiceWorkerUpdate(swRegistration, {
    force: true,
    onUpdateHint: () => requestAppUpdateCheck(true),
  });
}

/** Uma vez: remove SW/cache antigos que serviam bundle desatualizado. */
async function resetLegacyServiceWorkerOnce(): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false;
  try {
    if (localStorage.getItem(SW_RESET_KEY)) return false;
    const regs = await navigator.serviceWorker.getRegistrations();
    if (regs.length === 0) {
      localStorage.setItem(SW_RESET_KEY, '1');
      return false;
    }
    await Promise.all(regs.map((r) => r.unregister()));
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    localStorage.setItem(SW_RESET_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

function registerProductionServiceWorker() {
  void resetLegacyServiceWorkerOnce().then((didReset) => {
    if (didReset) window.location.reload();
  });

  const applyUpdate = registerSW({
    immediate: true,
    onNeedRefresh() {
      requestAppUpdateCheck(true);
    },
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      swRegistration = registration;
      attachServiceWorkerUpdateProbes(registration, () => requestAppUpdateCheck(true));
      void probeServiceWorkerUpdate(registration, {
        force: true,
        onUpdateHint: () => requestAppUpdateCheck(true),
      });
    },
    onRegisterError(error) {
      console.error('[PWA] Falha ao registrar o Service Worker:', error);
    },
  });
  bindPwaApplyUpdate(applyUpdate);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onAppForeground();
  });

  window.addEventListener('pageshow', (event) => {
    if (event.persisted) onAppForeground();
  });

  window.addEventListener('focus', onAppForeground);

  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void probeServiceWorkerUpdate(swRegistration, {
        onUpdateHint: () => requestAppUpdateCheck(true),
      });
    }
  }, SW_BACKGROUND_PROBE_MS);
}

function bootstrapApp() {
  const isLocal = typeof window !== 'undefined' && (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === '0.0.0.0' ||
    window.location.hostname.includes('localhost')
  );

  if (import.meta.env.PROD && isCanonicalAppOrigin() && !isLocal) {
    reconcileStaleAppliedBuild();
    initPwaInstallController();
    registerProductionServiceWorker();
  } else if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) {
        void registration.unregister();
      }
    });
  }

  const rootEl = document.getElementById('root');
  if (!rootEl) {
    throw new Error('#root não encontrado');
  }

  try {
    sessionStorage.removeItem('axecloud_stale_boot_retries');
  } catch {
    /* */
  }
  document.getElementById('axecloud-boot')?.remove();
  cleanBrowserUrl();

  if (import.meta.env.PROD && isCanonicalAppOrigin() && !isLocal) {
    startBuildVersionPolling();
  }

  createRoot(rootEl).render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <AppErrorBoundary>
          <PwaUpdateBanner />
          <EmergencyReloadBeacon />
          <MemberSessionBoundary><AppRouter /></MemberSessionBoundary>
          <GoogleAnalytics />
        </AppErrorBoundary>
      </MotionConfig>
    </StrictMode>,
  );
  hideSeoStaticFallbackAfterHydration('axecloud-app-ready');
}

if (!redirectToCanonicalOriginIfNeeded()) {
  if (import.meta.env.PROD && isMarketingDocumentPath(window.location.pathname)) {
    void escapeAppBundleOnMarketingUrl().then((escaped) => {
      if (!escaped) window.location.replace('/');
    });
  } else {
    bootstrapApp();
  }
}
