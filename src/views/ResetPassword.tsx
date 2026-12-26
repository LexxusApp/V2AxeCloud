import React, { useState } from 'react';
import {LoginFrame,PasswordField} from '../components/login/LoginFrame';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { cn } from '../lib/utils';
import { ROUTES } from '../lib/routes';
import { navigateTo } from '../lib/navigation';
import { navigateToMarketingDocument } from '../lib/purgeServiceWorker';
import { SITE_TITLE } from '../constants/seoBrandKeywords';
import { humanizePasswordPolicyError, PASSWORD_HINT_PT, validateStrongPassword } from '../../lib/passwordPolicy';

export default function ResetPassword() {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (newPassword !== confirmPassword) {
      setError('A confirmação da senha não confere.');
      return;
    }
    const passwordCheck = validateStrongPassword(newPassword);
    if (passwordCheck.ok === false) {
      setError(passwordCheck.message);
      return;
    }

    setLoading(true);
    try {
      const checkResponse = await fetch('/api/v1/auth/password/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: newPassword }),
      });
      if (!checkResponse.ok) {
        const payload = await checkResponse.json().catch(() => ({}));
        throw new Error(payload.error || 'A senha escolhida não passou pela verificação de segurança.');
      }
      const { error: updateErr } = await supabase.auth.updateUser({ password: newPassword });
      if (updateErr) throw updateErr;
      await supabase.auth.signOut();
      navigateTo(`${ROUTES.login}?modo=zelador&updated=true`, true);
    } catch (err: unknown) {
      const msg = String((err as { message?: string })?.message || '').toLowerCase();
      if (msg.includes('session') || msg.includes('jwt') || msg.includes('expired')) {
        setError('Este link expirou ou já foi usado. Solicite uma nova recuperação de senha.');
      } else {
        setError(humanizePasswordPolicyError(err, 'Não foi possível redefinir a senha.'));
      }
    } finally {
      setLoading(false);
    }
  }

  return <LoginFrame><section className="login-shell recovery-shell" aria-labelledby="reset-title">
    <a className="back-button" href={ROUTES.login+'?modo=zelador'}><ArrowLeft size={17}/>Voltar para entrar</a>
    <h1 id="reset-title">Definir nova senha</h1><p className="intro">Escolha uma nova senha para acessar a gestão da sua casa.</p>
    <form onSubmit={handleSubmit}>
      <PasswordField id="reset-password" label="Nova senha" value={newPassword} onChange={setNewPassword} autoComplete="new-password" disabled={loading}/>
      <PasswordField id="reset-confirmation" label="Confirme a nova senha" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" disabled={loading}/>
      <p className="field-hint">{PASSWORD_HINT_PT}</p>{error&&<p className="error" role="alert">{error}</p>}
      <button className="submit" disabled={loading}>{loading?'Salvando…':'Salvar nova senha'}<ArrowRight size={18}/></button>
    </form>
  </section></LoginFrame>;
}
