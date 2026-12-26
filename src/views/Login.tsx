import MemberAccessLink from '../components/MemberAccessLink';
import React, { useState, useEffect, useRef } from 'react';
import {LoginFrame,LoginPanels,PasswordField} from '../components/login/LoginFrame';
import { supabase } from '../lib/supabase';
import { cn } from '../lib/utils';
import { writeCachedTenantIdForUser } from '../lib/tenantCache';
import { resolveTenantFromSupabase } from '../lib/resolveTenantFromSupabase';
import { authFetch } from '../lib/authenticatedFetch';
import { ROUTES } from '../lib/routes';
import { navigateToMarketingDocument } from '../lib/purgeServiceWorker';
import { SITE_TITLE } from '../constants/seoBrandKeywords';
import { isValidFilhoLoginId, normalizeFilhoLoginIdInput } from '../../lib/filhoMatricula';
import { validateStrongPassword } from '../../lib/passwordPolicy';
import {
  clearRememberedLoginEmail,
  readRememberedLoginEmail,
  writeRememberedLoginEmail,
  clearRememberedMemberLogin,
  readRememberedMemberLogin,
  writeRememberedMemberLogin,
  readRememberLoginPreference,
  writeRememberLoginPreference,
} from '../lib/loginRemember';

const FILHO_FLAG_KEY = 'axecloud_is_filho';
const FILHO_FLAG_USER_KEY = 'axecloud_is_filho_user_id';

type LoginRole = 'zelador' | 'membro' | null;

interface RestoredAccountInfo {
  isRestored: boolean;
  email: string;
  nomeZelador: string;
  nomeTerreiro: string;
}

function formatZeladorGreeting(name: string): string {
  if (!name) return 'Zelador(a)';
  return name.split(',')[0].trim();
}

async function postAuthAuditLog(
  payload: {
    action: 'auth.login_success' | 'auth.login_failed';
    status: 'success' | 'failed';
    terreiroId?: string | null;
    details?: Record<string, unknown>;
  },
  accessToken?: string | null
) {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    await fetch('/api/auth/audit-log', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    /* auditoria best-effort */
  }
}

function humanizeAuthError(err: unknown): string {
  const msg = String((err as { message?: string })?.message || err || '').trim();
  const lower = msg.toLowerCase();
  if (!msg) return 'Não foi possível efetuar o login. Tente novamente em instantes.';

  if (lower.includes('failed to fetch') || lower === 'load failed' || lower.includes('networkerror') || lower.includes('network request failed')) {
    return 'Não conseguimos conectar ao servidor. Verifique sua internet, aguarde alguns segundos e tente de novo.';
  }
  if (lower.includes('timeout') || lower.includes('aborted')) {
    return 'O servidor demorou para responder. Tente novamente em alguns instantes.';
  }
  if (lower.includes('502') || lower.includes('503') || lower.includes('504') || lower.includes('bad gateway') || lower.includes('service unavailable') || msg.startsWith('<!')) {
    return 'O servidor está sendo atualizado no momento. Tente entrar novamente em alguns instantes.';
  }
  if (lower.includes('invalid login credentials') || lower.includes('invalid email or password') || lower.includes('invalid_grant')) {
    return 'E-mail ou senha incorretos. Confira os dados e tente de novo.';
  }
  if (lower.includes('registro ou cpf incorretos') || lower.includes('identificação ou cpf') || lower.includes('invalid_credentials')) {
    return 'Identificação ou senha incorretas. Confira os dados ou procure a zeladoria.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Confirme seu e-mail antes de entrar.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests') || lower.includes('muitas tentativas')) {
    return 'Muitas tentativas seguidas. Aguarde 1 minuto e tente de novo.';
  }
  if (lower.includes('jwt') && lower.includes('expir')) {
    return 'Sua sessão expirou. Faça login novamente.';
  }
  if (lower.includes('user banned') || lower.includes('user_banned')) {
    return 'Conta bloqueada. Entre em contato com o suporte.';
  }
  if (lower.includes('password should be at least')) {
    return 'A senha precisa ter pelo menos 6 caracteres.';
  }
  if (lower.includes('authapierror') || lower.includes('internal server error') || lower.includes('database error')) {
    return 'Instabilidade temporária no acesso. Tente novamente em instantes.';
  }
  return msg;
}

function persistFilhoFlag(isFilho: boolean, userId?: string | null) {
  try {
    if (isFilho) {
      localStorage.setItem(FILHO_FLAG_KEY, 'true');
      if (userId) localStorage.setItem(FILHO_FLAG_USER_KEY, userId);
      else localStorage.removeItem(FILHO_FLAG_USER_KEY);
      return;
    }
    localStorage.removeItem(FILHO_FLAG_KEY);
    localStorage.removeItem(FILHO_FLAG_USER_KEY);
  } catch {
    // no-op
  }
}

function isFilhoLoginModeParam(raw: string | null): boolean {
  const v = String(raw || '')
    .trim()
    .toLowerCase();
  return v === 'filho' || v === 'filho-de-santo' || v === 'filhos' || v === 'membro' || v === '1' || v === 'true';
}

function isZeladorLoginModeParam(raw: string | null): boolean {
  const v = String(raw || '')
    .trim()
    .toLowerCase();
  return v === 'zelador' || v === 'lider' || v === 'admin' || v === 'pai' || v === 'mae';
}

function normalizeLoginPhone(input: string): string {
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('0') && digits.length >= 11) {
    digits = digits.replace(/^0+/, '');
  }
  return digits;
}

export default function Login() {
  const [accessToken] = useState(() => typeof window === 'undefined' ? null : new URLSearchParams(window.location.hash.slice(1)).get('member-access'));
  return accessToken !== null ? <MemberAccessLink token={accessToken} /> : <LoginForm />;
}

function LoginForm() {
  const bootMode = (() => {
    if (typeof window === 'undefined') return null as LoginRole;
    const params = new URLSearchParams(window.location.search);
    const modo = params.get('modo') || params.get('mode');
    if (isFilhoLoginModeParam(modo)) return 'membro';
    if (isZeladorLoginModeParam(modo)) return 'zelador';
    return null;
  })();

  const [role, setRole] = useState<LoginRole>(bootMode);
  const [email, setEmail] = useState(() => readRememberedLoginEmail() || '');
  const [password, setPassword] = useState('');
  const [childId, setChildId] = useState(() => readRememberedMemberLogin() || '');
  const [cpfPrefix, setCpfPrefix] = useState('');
  const [rememberMe, setRememberMe] = useState(readRememberLoginPreference);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [showAlert, setShowAlert] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('updated') === 'true';
  });
  const alertHideTimerRef = useRef<number | null>(null);
  const [restoredAccount, setRestoredAccount] = useState<RestoredAccountInfo | null>(null);
  const [checkingRestored, setCheckingRestored] = useState(false);
  const [newRestoredPassword, setNewRestoredPassword] = useState('');
  const [confirmRestoredPassword, setConfirmRestoredPassword] = useState('');
  const [showRestoredPassword, setShowRestoredPassword] = useState(false);
  const [restoredSubmitting, setRestoredSubmitting] = useState(false);
  const [restoredError, setRestoredError] = useState<string | null>(null);

  const authBusyRef=useRef(false);
  const isMembro = role === 'membro';

  useEffect(() => {
    writeRememberLoginPreference(rememberMe);
    if (!role) return;
    if (rememberMe) {
      if (isMembro) {
        writeRememberedMemberLogin(childId.trim());
      } else {
        writeRememberedLoginEmail(email.trim());
      }
    } else {
      if (isMembro) clearRememberedMemberLogin();
      else clearRememberedLoginEmail();
    }
  }, [email, childId, rememberMe, isMembro, role]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const updated = params.get('updated') === 'true';
    const modo = params.get('modo') || params.get('mode');
    const modoFilho = isFilhoLoginModeParam(modo);
    const modoZelador = isZeladorLoginModeParam(modo);

    if (modoFilho) {
      setRole('membro');
    } else if (modoZelador) {
      setRole('zelador');
    }

    if (!updated && !modoFilho && !modoZelador) return;

    const cleanUrl=new URL(window.location.href);
    cleanUrl.searchParams.delete('updated');
    window.history.replaceState({}, document.title, cleanUrl);

    if (!updated) return;

    alertHideTimerRef.current = window.setTimeout(() => {
      setShowAlert(false);
      alertHideTimerRef.current = null;
    }, 4000);

    return () => {
      if (alertHideTimerRef.current) {
        clearTimeout(alertHideTimerRef.current);
        alertHideTimerRef.current = null;
      }
    };
  }, []);

  useEffect(()=>{
    const onBack=()=>{const params=new URLSearchParams(location.search);const value=params.get('modo')||params.get('mode');
      setRole(isFilhoLoginModeParam(value)?'membro':isZeladorLoginModeParam(value)?'zelador':null);
      setPassword('');setCpfPrefix('');setError(null);setRestoredAccount(null);};
    window.addEventListener('popstate',onBack);return()=>window.removeEventListener('popstate',onBack);
  },[]);

  const checkRestoredAccount = async (targetEmail: string): Promise<RestoredAccountInfo | null> => {
    const cleanEmail = targetEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      return null;
    }
    try {
      setCheckingRestored(true);
      const res = await fetch('/api/v1/auth/check-restored-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data.isRestored) {
        const accInfo: RestoredAccountInfo = {
          isRestored: true,
          email: data.email || cleanEmail,
          nomeZelador: data.nomeZelador || 'Zelador(a)',
          nomeTerreiro: data.nomeTerreiro || 'Sua Casa de Santo',
        };
        setRestoredAccount(accInfo);
        return accInfo;
      }
    } catch {
      /* verificação best-effort */
    } finally {
      setCheckingRestored(false);
    }
    return null;
  };

  const handleSetupRestoredPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restoredAccount) return;
    setRestoredError(null);

    if (newRestoredPassword !== confirmRestoredPassword) {
      setRestoredError('A confirmação da nova senha não confere.');
      return;
    }

    const policy = validateStrongPassword(newRestoredPassword);
    if (policy.ok === false) {
      setRestoredError(policy.message);
      return;
    }

    setRestoredSubmitting(true);
    try {
      const res = await fetch('/api/v1/auth/setup-restored-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: restoredAccount.email,
          newPassword: newRestoredPassword,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Não foi possível definir a nova senha.');
      }

      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: restoredAccount.email,
        password: newRestoredPassword,
      });

      if (signInErr) throw signInErr;

      if (rememberMe) {
        writeRememberedLoginEmail(restoredAccount.email);
      }

      const {
        data: { session: postSession },
      } = await supabase.auth.getSession();

      if (postSession?.user) {
        persistFilhoFlag(false, postSession.user.id);
        let tenantId = postSession.user.id;
        try {
          const r = await authFetch(
            `/api/tenant-info?userId=${encodeURIComponent(postSession.user.id)}&email=${encodeURIComponent(postSession.user.email || '')}`,
            {},
            postSession.access_token
          );
          if (r.ok) {
            const j = await r.json();
            tenantId = String(j.tenant_id || '').trim() || postSession.user.id;
            writeCachedTenantIdForUser(postSession.user.id, tenantId);
          } else {
            writeCachedTenantIdForUser(postSession.user.id, postSession.user.id);
          }
        } catch {
          writeCachedTenantIdForUser(postSession.user.id, postSession.user.id);
        }

        void postAuthAuditLog(
          {
            action: 'auth.login_success',
            status: 'success',
            terreiroId: tenantId,
            details: {
              surface: 'app',
              mode: 'zelador',
              email: postSession.user.email,
              userId: postSession.user.id,
              restoredLogin: true,
            },
          },
          postSession.access_token
        );
      }

      window.location.href = ROUTES.dashboard;
    } catch (err: unknown) {
      setRestoredError(humanizeAuthError(err));
    } finally {
      setRestoredSubmitting(false);
    }
  };

  const switchRole = (next: LoginRole) => {
    if (loading||restoredSubmitting) return;
    const url=new URL(window.location.href);
    url.searchParams.delete('mode');
    if(next)url.searchParams.set('modo',next==='membro'?'filho':'zelador');else url.searchParams.delete('modo');
    window.history.pushState({},'',url);
    setPassword('');setCpfPrefix('');
    setRole(next);
    setError(null);
    setInfo(null);
    setRestoredAccount(null);
    setRestoredError(null);
    if (next === 'zelador' && email && email.includes('@') && email.includes('.')) {
      void checkRestoredAccount(email);
    }
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusyRef.current||!role) return;
    authBusyRef.current=true;
    const filhoSurface = role === 'membro';
    setLoading(true);
    setError(null);
    setInfo(null);

    try {
      if (!filhoSurface) {
        persistFilhoFlag(false);
        const loginEmail = email.trim();
        if (!loginEmail || !loginEmail.includes('@')) {
          throw new Error('Informe o e-mail cadastrado pelo zelador para entrar.');
        }
        if (!password) {
          throw new Error('Digite sua senha para entrar.');
        }
        const { error: signErr } = await supabase.auth.signInWithPassword({
          email: loginEmail,
          password,
        });

        if (signErr) throw signErr;
        if (rememberMe) {
          writeRememberedLoginEmail(loginEmail);
        } else {
          clearRememberedLoginEmail();
        }
      } else {
        const inputTrimmed = childId.trim();
        if (rememberMe) {
          writeRememberedMemberLogin(inputTrimmed);
        } else {
          clearRememberedMemberLogin();
        }
        const isEmailInput = inputTrimmed.includes('@');
        const digitsOnly = inputTrimmed.replace(/\D/g, '');
        const normPhone = normalizeLoginPhone(inputTrimmed);
        const isPhoneInput = !isEmailInput && normPhone.length >= 8 && digitsOnly.length <= 16 && !inputTrimmed.toUpperCase().startsWith('AXC-');

        if (!isEmailInput && !isPhoneInput && !isValidFilhoLoginId(inputTrimmed)) {
          throw new Error('Informe seu E-mail, WhatsApp ou Registro (ex.: AXC-2021-B2CA).');
        }
        if (!cpfPrefix) {
          throw new Error('Digite sua senha.');
        }

        const loginPayloadId = isEmailInput
          ? inputTrimmed
          : (isPhoneInput ? normPhone : (normalizeFilhoLoginIdInput(inputTrimmed) || inputTrimmed));

        const response = await fetch('/api/auth/filho-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            childId: loginPayloadId,
            password: cpfPrefix,
          }),
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || 'Identificação ou senha incorretas.');
        }

        // A navegação por SIGNED_IN ocorre dentro de setSession. Marcar o
        // modo membro antes da sessão impede abrir a zeladoria por engano.
        persistFilhoFlag(true);
        if (data.access_token && data.refresh_token) {
          const { error: signInError } = await supabase.auth.setSession({
            access_token: data.access_token,
            refresh_token: data.refresh_token,
          });
          if (signInError) throw signInError;
        } else if (data.email && data.password) {
          const { error: signInError } = await supabase.auth.signInWithPassword({
            email: data.email,
            password: data.password,
          });
          if (signInError) throw signInError;
        } else {
          throw new Error('Resposta de login inválida.');
        }
        persistFilhoFlag(true);
      }

      const {
        data: { session: postSession },
      } = await supabase.auth.getSession();
      if (postSession?.user) {
        persistFilhoFlag(filhoSurface, postSession.user.id);
        if (filhoSurface) {
          try {
            const r = await authFetch(
              `/api/tenant-info?userId=${encodeURIComponent(postSession.user.id)}&email=${encodeURIComponent(postSession.user.email || '')}`,
              {},
              postSession.access_token
            );
            let tenantId = '';
            let nomeTerreiro = '';
            if (r.ok) {
              const j = await r.json();
              tenantId = String(j.tenant_id || '').trim();
              nomeTerreiro = String(j.nome_terreiro || '').trim();
            }
            if (!tenantId || tenantId === postSession.user.id) {
              tenantId = await resolveTenantFromSupabase(
                postSession.user.id,
                postSession.user.email
              );
            }
            if (tenantId && tenantId !== postSession.user.id) {
              writeCachedTenantIdForUser(postSession.user.id, tenantId, nomeTerreiro || undefined);
            }
            void postAuthAuditLog(
              {
                action: 'auth.login_success',
                status: 'success',
                terreiroId: tenantId || null,
                details: {
                  surface: 'app',
                  mode: 'filho',
                  email: postSession.user.email,
                  userId: postSession.user.id,
                },
              },
              postSession.access_token
            );
          } catch {
            const tenantId = await resolveTenantFromSupabase(
              postSession.user.id,
              postSession.user.email
            );
            if (tenantId && tenantId !== postSession.user.id) {
              writeCachedTenantIdForUser(postSession.user.id, tenantId);
            }
            void postAuthAuditLog(
              {
                action: 'auth.login_success',
                status: 'success',
                terreiroId: tenantId || null,
                details: {
                  surface: 'app',
                  mode: 'filho',
                  email: postSession.user.email,
                  userId: postSession.user.id,
                  tenantResolve: 'fallback',
                },
              },
              postSession.access_token
            );
          }
        } else {
          let tenantId = postSession.user.id;
          try {
            const r = await authFetch(
              `/api/tenant-info?userId=${encodeURIComponent(postSession.user.id)}&email=${encodeURIComponent(postSession.user.email || '')}`,
              {},
              postSession.access_token
            );
            if (r.ok) {
              const j = await r.json();
              tenantId = String(j.tenant_id || '').trim() || postSession.user.id;
              writeCachedTenantIdForUser(postSession.user.id, tenantId);
            } else {
              writeCachedTenantIdForUser(postSession.user.id, postSession.user.id);
            }
          } catch {
            writeCachedTenantIdForUser(postSession.user.id, postSession.user.id);
          }
          void postAuthAuditLog(
            {
              action: 'auth.login_success',
              status: 'success',
              terreiroId: tenantId,
              details: {
                surface: 'app',
                mode: 'zelador',
                email: postSession.user.email,
                userId: postSession.user.id,
              },
            },
            postSession.access_token
          );
        }
      }
    } catch (err: unknown) {
      if (role === 'zelador') {
        const restored = await checkRestoredAccount(email);
        if (restored) {
          setError(null);
          return;
        }
      }
      const msg = humanizeAuthError(err);
      void postAuthAuditLog({
        action: 'auth.login_failed',
        status: 'failed',
        terreiroId: null,
        details: {
          surface: 'app',
          mode: role === 'membro' ? 'filho' : 'zelador',
          ...(role === 'membro' ? { childId } : { email: email.trim().toLowerCase() }),
          message: msg.slice(0, 300),
        },
      });
      setError(msg);
    } finally {
      authBusyRef.current=false;
      setLoading(false);
    }
  };

  return <LoginFrame><LoginPanels role={role} onChoose={switchRole} email={email} setEmail={setEmail}
    memberId={childId} setMemberId={setChildId} password={password} setPassword={setPassword}
    memberPassword={cpfPrefix} setMemberPassword={setCpfPrefix} remember={rememberMe} setRemember={setRememberMe}
    busy={loading||restoredSubmitting} error={error} info={info} updated={showAlert} onSubmit={handleAuth}
    onEmailBlur={()=>{void checkRestoredAccount(email);}}
    restored={restoredAccount?<form onSubmit={handleSetupRestoredPassword}>
      <p className="help-box">Bem-vindo(a), {formatZeladorGreeting(restoredAccount.nomeZelador)}. Defina uma senha para retomar o acesso à sua casa.</p>
      <PasswordField id="restored-password" label="Nova senha" value={newRestoredPassword} onChange={setNewRestoredPassword} autoComplete="new-password" disabled={restoredSubmitting}/>
      <PasswordField id="restored-confirm" label="Confirme a nova senha" value={confirmRestoredPassword} onChange={setConfirmRestoredPassword} autoComplete="new-password" disabled={restoredSubmitting}/>
      {restoredError&&<p className="error" role="alert">{restoredError}</p>}
      <button className="submit" disabled={restoredSubmitting}>{restoredSubmitting?'Salvando…':'Definir senha e entrar'}</button>
    </form>:undefined}/></LoginFrame>;
}
