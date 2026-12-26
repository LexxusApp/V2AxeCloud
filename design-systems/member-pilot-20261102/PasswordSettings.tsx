import { useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { readJson } from './data';
import { ErrorBox } from './ui';
import { validateStrongPassword } from '../../lib/passwordPolicy';
import './password-settings.css';

export function PasswordSettings() {
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirmPassword, setConfirm] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const lock = useRef(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    setError(''); setSuccess('');
    const policy = validateStrongPassword(newPassword);
    if (policy.ok === false) { setError(policy.message); return; }
    if (/\s/.test(newPassword)) { setError('A nova senha não pode conter espaços.'); return; }
    if (newPassword !== confirmPassword) { setError('A confirmação da nova senha não confere.'); return; }
    if (newPassword === currentPassword) { setError('A nova senha deve ser diferente da senha atual.'); return; }
    lock.current = true; setBusy(true);
    try {
      const result = await readJson('/api/v1/filho/change-password', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      if (result.success !== true) throw Error('Não foi possível confirmar a alteração. Tente novamente.');
      setCurrent(''); setNew(''); setConfirm(''); setVisible(false);
      setSuccess('Senha alterada com sucesso. Use a nova senha no próximo acesso.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível alterar a senha.');
    } finally { lock.current = false; setBusy(false); }
  }
  return <section className="mp-paper mp-password-settings" aria-labelledby="mp-password-heading">
    <h2 id="mp-password-heading"><LockKeyhole size={20} />Alterar minha senha</h2>
    <p>Escolha uma senha pessoal para entrar no AxéCloud.</p>
    <form onSubmit={save} aria-busy={busy}>
      <div className="mp-password-fields">
        <label htmlFor="mp-current-password">Senha atual
          <input id="mp-current-password" type={visible ? 'text' : 'password'} autoComplete="current-password"
            required maxLength={128} value={currentPassword} disabled={busy} onChange={e => setCurrent(e.target.value)} />
        </label>
        <label htmlFor="mp-new-password">Nova senha
          <input id="mp-new-password" type={visible ? 'text' : 'password'} autoComplete="new-password"
            required minLength={8} maxLength={128} value={newPassword} disabled={busy} aria-describedby="mp-password-hint"
            onChange={e => setNew(e.target.value)} />
        </label>
        <label htmlFor="mp-confirm-password">Confirmar nova senha
          <input id="mp-confirm-password" type={visible ? 'text' : 'password'} autoComplete="new-password"
            required minLength={8} maxLength={128} value={confirmPassword} disabled={busy} onChange={e => setConfirm(e.target.value)} />
        </label>
      </div>
      <p id="mp-password-hint" className="mp-muted">Use de 8 a 128 caracteres, com maiúscula, minúscula, número e símbolo. Sem espaços.</p>
      {error && <ErrorBox message={error} />}
      {success && <p className="mp-success" role="status">{success}</p>}
      <div className="mp-password-actions">
        <button className="mp-btn secondary" type="button" aria-pressed={visible} disabled={busy} onClick={() => setVisible(v => !v)}>
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}{visible ? 'Ocultar senhas' : 'Mostrar senhas'}
        </button>
        <button className="mp-btn" disabled={busy || !currentPassword || !newPassword || !confirmPassword}>
          <LockKeyhole size={16} />{busy ? 'Alterando…' : 'Alterar senha'}
        </button>
      </div>
    </form>
  </section>;
}
