import { useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { authFetch } from '../lib/authenticatedFetch';
import { endRevokedMemberSession } from '../lib/revokedMemberSession';

const memberIdentity = (user: any) => user?.user_metadata?.role === 'filho' || /@axecloud\.internal$/i.test(user?.email || '');
function initialState() {
  try { return memberIdentity(JSON.parse(localStorage.getItem('axecloud-auth-token') || 'null')?.user) ? 'checking' : 'allowed'; }
  catch { return 'allowed'; }
}
/** A cached legacy dashboard must not render until a member's current binding is confirmed. */
export function MemberSessionBoundary({ children }: { children: ReactNode }) {
  const [state, setState] = useState(initialState);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true, pending = false;
    const revoked = () => { if (active) setState('checking'); };
    const check = async () => {
      if (pending || document.visibilityState === 'hidden') return;
      pending = true;
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!active) return;
        if (!session || !memberIdentity(session.user)) { setState('allowed'); return; }
        const response = await authFetch('/api/v1/filho/profile', { cache: 'no-store' });
        const data = await response.json();
        if (!active) return;
        if ([401,404].includes(response.status) || data.code === 'MEMBER_ACCESS_REVOKED') {
          setState('checking'); void endRevokedMemberSession(session.user.id); return;
        }
        if (!response.ok || !data.data?.id) throw Error('Vínculo indisponível');
        setState('allowed');
      } catch { if (active) setState(current => current === 'allowed' ? current : 'error'); }
      finally { pending = false; }
    };
    void check();
    const timer = setInterval(() => void check(), 30000);
    const visible = () => { if (document.visibilityState !== 'hidden') void check(); };
    window.addEventListener('focus', visible); document.addEventListener('visibilitychange', visible);
    window.addEventListener('axecloud:member-access-revoked', revoked);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', visible); document.removeEventListener('visibilitychange', visible); window.removeEventListener('axecloud:member-access-revoked', revoked); };
  }, [attempt]);
  if (state === 'allowed') return <>{children}</>;
  return <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center" role="status">
    <p>{state === 'error' ? 'Não foi possível validar seu vínculo agora.' : 'Verificando seu acesso…'}</p>
    {state === 'error' && <button type="button" onClick={() => { setState('checking'); setAttempt(n => n + 1); }}>Tentar novamente</button>}
  </div>;
}
