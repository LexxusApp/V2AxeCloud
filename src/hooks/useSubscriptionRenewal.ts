import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { withCompatibleAbortTimeout } from '../lib/browserCapabilities';
import { authFetch, getAccessToken } from '../lib/authenticatedFetch';
import { endedRenewalCharge, parseRenewalCharge, renewalAccessActive, renewalJson, RenewalSessionError, type RenewalCharge, type RenewalCycle, type RenewalRequest } from '../lib/subscriptionRenewal';

type Phase = 'idle' | 'loading' | 'ready' | 'error' | 'session' | 'unavailable' | 'expired' | 'confirming' | 'active';
export function useSubscriptionRenewal(session: Session | null | undefined, onAccessRestored?: () => void | Promise<void>) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [charge, setCharge] = useState<RenewalCharge | null>(null);
  const [context, setContext] = useState({ tenantId: '', email: '', house: '', cycle: 'monthly' as RenewalCycle, amount: '' });
  const [checking, setChecking] = useState(false);
  const sessionRef = useRef(session); sessionRef.current = session;
  const restoredRef = useRef(onAccessRestored); restoredRef.current = onAccessRestored;
  const alive = useRef(false), generation = useRef(0), checkingRef = useRef(false), completedRef = useRef(false);
  const accountRef = useRef('');
  const existingTxidRef = useRef('');
  const creationRef = useRef<{ key: string; promise: Promise<Record<string, unknown>> } | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const request: RenewalRequest = useCallback(async (path, init) => {
    const token = await getAccessToken() || sessionRef.current?.access_token;
    if (!token) throw new RenewalSessionError();
    if (controllerRef.current?.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const parent=controllerRef.current?.signal;if(!parent)throw new RenewalSessionError();
    try{return await withCompatibleAbortTimeout(parent,20000,signal=>authFetch(path,{...init,signal},token));}
    catch(reason){if(parent.aborted)throw reason;if(reason instanceof DOMException&&reason.name==='AbortError')throw new Error('A consulta demorou mais que o esperado. Tente novamente.');throw reason;}
  }, []);

  const restored = useCallback(async (tenant:string) => {
    if (!alive.current || completedRef.current || accountRef.current!==tenant || (sessionRef.current?.user?.id && sessionRef.current.user.id!==tenant)) return;
    completedRef.current = true; setPhase('active'); setError(''); setNotice('');
    try { await restoredRef.current?.(); }
    catch { if (alive.current) setNotice('Seu acesso já está liberado. Use o botão para abrir o painel.'); }
  }, []);

  const fail = useCallback((reason: unknown) => {
    if (!alive.current || (reason instanceof DOMException && reason.name === 'AbortError')) return;
    setError(reason instanceof Error ? reason.message : 'Não foi possível consultar a assinatura. Tente novamente.');
    setPhase(reason instanceof RenewalSessionError ? 'session' : 'error');
  }, []);

  const initialize = useCallback(async (createCharge = false) => {
    const current = ++generation.current;
    setPhase('loading'); setError(''); setNotice('');
    try {
      const identity = sessionRef.current || (await supabase.auth.getSession()).data.session;
      if (!identity?.user?.id) throw new RenewalSessionError();
      const tenant = identity.user.id;
      accountRef.current = tenant;
      const body = await renewalJson(request, '/api/v1/checkout/efi/context?tenantId=' + encodeURIComponent(tenant));
      if (body.tenantId !== tenant) throw new RenewalSessionError();
      if (!alive.current || current !== generation.current) return;
      existingTxidRef.current = typeof body.efiPixTxid === 'string' ? body.efiPixTxid : '';
      const cycle: RenewalCycle = body.billingCycle === 'annual' ? 'annual' : 'monthly';
      setContext({tenantId:tenant,email:String(body.email||identity.user.email||''),house:String(body.nomeTerreiro||''),cycle,amount:''});
      if (body.active === true && await renewalAccessActive(request, tenant)) { await restored(tenant); return; }
      const config = await renewalJson(request, '/api/v1/checkout/efi/config?billingCycle=' + cycle);
      if (!alive.current || current !== generation.current) return;
      setContext({ tenantId: tenant, email: String(body.email||identity.user.email||''), house: String(body.nomeTerreiro || ''), cycle, amount: String(config.amountLabel || '') });
      if (config.pixAvailable !== true) { setCharge(null); setPhase('unavailable'); return; }
      // Opening the lock screen only reads context. Creating/reusing a Pix requires a button click.
      if (!createCharge) { setPhase('idle'); return; }
      const key = tenant + ':' + cycle;
      if (creationRef.current?.key !== key) creationRef.current = { key, promise: renewalJson(request, '/api/v1/checkout/efi/pix', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: tenant, purpose: 'renewal', billingCycle: cycle }),
      }) };
      const result = await creationRef.current.promise;
      if (!alive.current || current !== generation.current) return;
      if (result.alreadyActive === true) {
        const active=await renewalAccessActive(request,tenant);
        if(!alive.current||current!==generation.current)return;
        if(active){await restored(tenant);return;}
        if (result.paid === true) { setPhase('confirming'); return; }
        throw new Error('Ainda não foi possível confirmar a liberação. Consulte o pagamento novamente.');
      }
      const next = parseRenewalCharge(result, cycle);setCharge(next);setPhase(endedRenewalCharge(next.status) ? 'expired' : 'ready');
    } catch (reason) { if (current === generation.current) { creationRef.current = null; fail(reason); } }
  }, [request, restored, fail]);

  useEffect(() => {
    alive.current = true;completedRef.current = false;
    controllerRef.current = new AbortController();
    // A StrictMode remount may have aborted the previous request. Do not retain its promise.
    creationRef.current = null;existingTxidRef.current = '';setCharge(null);setContext({ tenantId: '', email: '', house: '', cycle: 'monthly', amount: '' });
    void initialize();
    return () => { alive.current = false;generation.current++;controllerRef.current?.abort(); };
  }, [session?.user?.id, initialize]);

  const check = useCallback(async (manual = false) => {
    const tenant = context.tenantId;
    if (!tenant || checkingRef.current || completedRef.current || !alive.current) return;
    checkingRef.current = true;if (manual) {setChecking(true);setNotice('');}
    try {
      if(await renewalAccessActive(request,tenant)){await restored(tenant);return;}
      if (!alive.current || accountRef.current !== tenant) return;
      let paid=false;
      const txid = charge?.txid || existingTxidRef.current;
      if (txid) {
        const result = await renewalJson(request, '/api/v1/checkout/efi/pix/' + encodeURIComponent(txid) + '/status?tenantId=' + encodeURIComponent(tenant));
        if (!alive.current || accountRef.current !== tenant) return;
        if (typeof result.paid !== 'boolean' || typeof result.status !== 'string') throw new Error('Não foi possível confirmar o pagamento com o provedor.');
        if (result.paid === true) {paid=true;setPhase('confirming');setError('');}
        else if (endedRenewalCharge(result.status)) {setPhase('expired');setNotice('Este código não está mais disponível. Gere um Pix para continuar.');return;}
      }
      const active = paid && await renewalAccessActive(request, tenant);
      if (!alive.current || accountRef.current !== tenant) return;
      if (active) await restored(tenant);
      else if (manual) setNotice('O pagamento ainda não foi confirmado. A consulta automática continua.');
    } catch (reason) {
      if (reason instanceof RenewalSessionError) fail(reason);
      else if (manual && alive.current) setNotice(reason instanceof Error ? reason.message : 'Não foi possível consultar agora. Tente novamente.');
    } finally { checkingRef.current = false;if (alive.current && manual) setChecking(false); }
  }, [context.tenantId, charge, request, restored, fail]);

  useEffect(() => {
    if (!context.tenantId || !['idle', 'ready', 'confirming'].includes(phase)) return;
    const interval = window.setInterval(() => { if (!document.hidden) void check(); }, 5000);
    const focus = () => { if (!document.hidden) void check(); };
    window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus);
    return () => {window.clearInterval(interval);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus);};
  }, [context.tenantId, phase, check]);

  return { phase, error, notice, charge, context, checking, check: () => check(true), retry: () => {
    if (phase === 'loading') return;creationRef.current = null;setCharge(null);void initialize(true);
  } };
}
