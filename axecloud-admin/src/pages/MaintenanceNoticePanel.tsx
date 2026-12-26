import { useEffect, useState, type FormEvent } from 'react';
import { CalendarClock, Eye, LoaderCircle, Megaphone, RefreshCw, Send, Square } from 'lucide-react';
import { apiJson } from '@/lib/api';
import MaintenanceNoticeBanner from '../../../src/components/app/MaintenanceNoticeBanner';
import { fromMaintenanceLocalDate, maintenanceNoticeVisible, toMaintenanceLocalDate, validateMaintenanceNotice, type MaintenanceNotice } from '../../../lib/maintenanceNotice';
import './maintenance-notice-panel.css';

type FormValues = { title: string; message: string; maintenanceStartsAt: string; maintenanceEndsAt: string; visibleFrom: string; visibleUntil: string };
const initial = (): FormValues => ({ title: 'Manutenção programada', message: '', maintenanceStartsAt: '', maintenanceEndsAt: '', visibleFrom: toMaintenanceLocalDate(new Date().toISOString()), visibleUntil: '' });
const valuesFrom = (notice: MaintenanceNotice): FormValues => ({ title: notice.title, message: notice.message, maintenanceStartsAt: toMaintenanceLocalDate(notice.maintenanceStartsAt), maintenanceEndsAt: toMaintenanceLocalDate(notice.maintenanceEndsAt), visibleFrom: toMaintenanceLocalDate(notice.visibleFrom), visibleUntil: toMaintenanceLocalDate(notice.visibleUntil) });
const payloadFrom = (form: FormValues): MaintenanceNotice => ({ ...form, maintenanceStartsAt: fromMaintenanceLocalDate(form.maintenanceStartsAt), maintenanceEndsAt: fromMaintenanceLocalDate(form.maintenanceEndsAt), visibleFrom: fromMaintenanceLocalDate(form.visibleFrom), visibleUntil: fromMaintenanceLocalDate(form.visibleUntil), published: true, revision: 'preview', updatedAt: '' });

export function MaintenanceNoticePanel() {
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState<MaintenanceNotice | null>(null);
  const [loading, setLoading] = useState(true), [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<'publish' | 'end' | null>(null);
  const [error, setError] = useState(''), [success, setSuccess] = useState(''), [dirty, setDirty] = useState(false);
  const [now, setNow] = useState(Date.now);
  async function load() {
    setLoading(true); setError('');
    try {
      const data = await apiJson<{ notice: MaintenanceNotice | null }>('/api/admin-console/maintenance-notice');
      setSaved(data.notice); setForm(data.notice ? valuesFrom(data.notice) : initial()); setReady(true); setDirty(false);
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível carregar o aviso.'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); const timer = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(timer); }, []);
  function change(key: keyof FormValues, value: string) {
    setForm(previous => ({ ...previous, [key]: value, ...(key === 'maintenanceEndsAt' && (!previous.visibleUntil || previous.visibleUntil === previous.maintenanceEndsAt) ? { visibleUntil: value } : {}) }));
    setDirty(true); setSuccess(''); setError('');
  }
  async function publish(event: FormEvent) {
    event.preventDefault(); if (busy || !ready) return;
    setError(''); setSuccess('');
    try {
      const payload = validateMaintenanceNotice(payloadFrom(form));
      setBusy('publish');
      const data = await apiJson<{ notice: MaintenanceNotice }>('/api/admin-console/maintenance-notice', { method: 'POST', body: JSON.stringify(payload) });
      if (!data.notice?.published || !data.notice.revision) throw new Error('A publicação não foi confirmada. Recarregue para conferir antes de tentar novamente.');
      setSaved(data.notice); setForm(valuesFrom(data.notice)); setDirty(false); setNow(Date.now());
      setSuccess(Date.parse(data.notice.visibleFrom) > Date.now() ? 'Aviso agendado. Ele aparecerá no horário definido para zeladores e membros de todos os terreiros.' : 'Aviso publicado. Ele aparecerá para zeladores e membros em até 30 segundos.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível publicar o aviso.'); }
    finally { setBusy(null); }
  }
  async function end() {
    if (busy || !saved?.published) return;
    setBusy('end'); setError(''); setSuccess('');
    try {
      const data = await apiJson<{ notice: MaintenanceNotice | null }>('/api/admin-console/maintenance-notice/end', { method: 'POST', body: '{}' });
      if (data.notice?.published) throw new Error('O encerramento não foi confirmado. Tente novamente.');
      setSaved(data.notice); setSuccess('Aviso encerrado. A tarja será retirada dos painéis em até 30 segundos.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível encerrar o aviso.'); }
    finally { setBusy(null); }
  }
  const active = maintenanceNoticeVisible(saved, now);
  const scheduled = saved?.published && Date.parse(saved.visibleFrom) > now;
  const status = active ? 'Em exibição' : scheduled ? 'Agendado' : saved ? 'Encerrado' : 'Nenhum aviso publicado';
  const preview = payloadFrom(form);
  const dateField = (key: keyof FormValues, label: string) => <label className="maintenance-admin-field" key={key} htmlFor={`maintenance-${key}`}><span>{label}</span><input id={`maintenance-${key}`} type="datetime-local" value={form[key]} onChange={e => change(key, e.target.value)} required /></label>;

  return <div className="maintenance-admin">
    <header className="maintenance-admin-heading"><div><h1><Megaphone size={23} aria-hidden="true" />Avisos do sistema</h1><p>Avise sobre manutenção e atualizações com uma tarja nos painéis de todas as casas.</p></div><span className={`maintenance-admin-status ${active || scheduled ? 'is-active' : ''}`}>{status}</span></header>
    <div className="maintenance-admin-grid">
      <form className="maintenance-admin-editor" onSubmit={publish}>
        <h2>Mensagem para os terreiros</h2><p className="maintenance-admin-hint">O aviso aparece para zeladores e membros, em todas as áreas do sistema.</p>
        <fieldset disabled={!ready || loading || Boolean(busy)}>
          <label className="maintenance-admin-field" htmlFor="maintenance-title"><span>Título</span><input id="maintenance-title" value={form.title} maxLength={100} onChange={e => change('title', e.target.value)} required /></label>
          <label className="maintenance-admin-field" htmlFor="maintenance-message"><span>Mensagem</span><textarea id="maintenance-message" rows={5} maxLength={600} value={form.message} placeholder="Vamos atualizar o AxéCloud. Durante esse período, o sistema poderá apresentar instabilidade." onChange={e => change('message', e.target.value)} required /><small aria-hidden="true">{form.message.length}/600 caracteres</small></label>
          <h3><CalendarClock size={17} aria-hidden="true" />Quando será a manutenção?</h3><p className="maintenance-admin-hint">Todos os horários abaixo são de Brasília, mesmo se você estiver em outra região.</p>
          <div className="maintenance-admin-dates">{dateField('maintenanceStartsAt', 'Início previsto')}{dateField('maintenanceEndsAt', 'Fim previsto')}</div>
          <h3>Quando a tarja deve aparecer?</h3><div className="maintenance-admin-dates">{dateField('visibleFrom', 'Começar a exibir')}{dateField('visibleUntil', 'Parar de exibir')}</div>
        </fieldset>
        {dirty && <p className="maintenance-admin-hint">Você tem alterações em edição. A tarja pública só muda ao publicar.</p>}
        {error && <p className="maintenance-admin-error" role="alert">{error}</p>}{success && <p className="maintenance-admin-success" role="status">{success}</p>}
        <div className="maintenance-admin-actions"><button className="maintenance-admin-publish" type="submit" disabled={!ready || loading || Boolean(busy)}>{busy === 'publish' ? <LoaderCircle size={17} className="maintenance-admin-spin" /> : <Send size={17} />}{saved?.published ? 'Publicar alterações' : 'Publicar aviso'}</button><button type="button" onClick={() => void end()} disabled={!saved?.published || loading || Boolean(busy)}>{busy === 'end' ? <LoaderCircle size={17} className="maintenance-admin-spin" /> : <Square size={15} />}Encerrar aviso</button></div>
        {!ready && !loading && <button className="maintenance-admin-retry" type="button" onClick={() => void load()}><RefreshCw size={15} />Tentar carregar novamente</button>}
        {loading && <p className="maintenance-admin-hint" role="status">Carregando aviso…</p>}
      </form>
      <section className="maintenance-admin-preview" aria-label="Prévia da tarja"><h2><Eye size={18} aria-hidden="true" />Como as casas vão ver</h2><p className="maintenance-admin-hint">Esta prévia acompanha sua edição. Publicar é o que coloca o aviso nos painéis.</p><div className="maintenance-admin-preview-frame"><div className="maintenance-admin-preview-top"><span>AxéCloud</span><small>Painel da casa</small></div><MaintenanceNoticeBanner notice={{ ...preview, title: form.title.trim() || 'Manutenção programada', message: form.message.trim() || 'Sua mensagem de manutenção aparecerá aqui.' }} /><div className="maintenance-admin-preview-content" aria-hidden="true"><span /><div><i /><i /><i /></div><span /></div></div><p className="maintenance-admin-hint">A tarja fica abaixo do cabeçalho, acompanha a rolagem e é retirada automaticamente no horário definido. Alterações chegam aos painéis abertos em até 30 segundos.</p></section>
    </div>
  </div>;
}
