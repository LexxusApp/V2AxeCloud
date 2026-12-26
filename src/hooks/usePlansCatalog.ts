import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchPlansCatalog,
  premiumDisplayFromCatalog,
  type PlansCatalogClient,
  type PremiumDisplayPrice,
} from '../lib/plansDisplay';

type Options = {
  tenantId?: string;
  /** Adia fetch de /api/plans para depois do idle — melhora FCP/LCP na landing. */
  defer?: boolean;
};

export function usePlansCatalog(options?: Options) {
  const tenantId = options?.tenantId;
  const defer = options?.defer ?? false;
  const [result, setResult] = useState<{ key?: string; plans: PlansCatalogClient }>({ plans: {} });
  const plans = result.key === tenantId ? result.plans : {};
  const [loading, setLoading] = useState(!defer);

  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    if (tenantId === '') {
      setLoading(true);
      return;
    }
    setLoading(true);
    try {
      if (tenantId === undefined) {
        const plans = await fetchPlansCatalog();
        if (sequence.current === request) setResult({ plans });
      } else {
        const { authFetch } = await import('../lib/authenticatedFetch');
        const res = await authFetch('/api/v1/checkout/efi/plans?tenantId=' + encodeURIComponent(tenantId), { cache: 'no-store' });
        if (!res.ok) throw new Error('Preço indisponível');
        const { plans } = await res.json();
        if (sequence.current === request) setResult({ key: tenantId, plans });
      }
    } catch {
      if (sequence.current === request) setResult({ key: tenantId, plans: {} });
    } finally {
      if (sequence.current === request) setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    if (!defer) {
      void refresh();
      return;
    }

    let cancelled = false;
    const run = () => {
      if (!cancelled) void refresh();
    };

    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(run, { timeout: 4000 });
      return () => {
        cancelled = true;
        cancelIdleCallback(id);
      };
    }

    const timer = window.setTimeout(run, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [defer, refresh]);

  const premium = useMemo(() => premiumDisplayFromCatalog(plans), [plans]);

  const ready = tenantId === undefined || !!plans.premium?.price_cents;
  return { plans, loading, refresh, premium: ready ? premium : {
    ...premium, label: loading ? '…' : 'Valor indisponível', annualLabel: loading ? '…' : 'Valor indisponível',
  } };
}

export type { PlansCatalogClient, PremiumDisplayPrice };
