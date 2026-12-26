import type {FormEvent} from 'react';
type Draft = {appointment_id: string; occurred_at: string; encounter_type: string; entity: string; private_notes: string; guidance: string; suggested_work: string; shared: boolean; amount: string};
export const newEncounterDraft = (): Draft => ({appointment_id: '', occurred_at: new Intl.DateTimeFormat('sv-SE', {timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(new Date()).replace(' ', 'T'), encounter_type: 'Consulta', entity: '', private_notes: '', guidance: '', suggested_work: '', shared: false, amount: ''});
export function CareEncounterForm({draft, onChange, onSubmit, busy, canCharge, services}: {
  draft: Draft; onChange: (value: Draft) => void; onSubmit: (e: FormEvent) => void; busy: boolean; canCharge: boolean; services: Array<Record<string, any>>;
}) {
  const patch = (key: keyof Draft, value: string | boolean) => onChange({...draft, [key]: value});
  return <form className="care-form" onSubmit={onSubmit}>
    <div className="care-form-pair">
      <label className="care-field">Tipo de atendimento<select aria-label="Tipo de atendimento" value={draft.encounter_type} onChange={e => patch('encounter_type', e.target.value)}>{['Consulta', 'Búzios', 'Atendimento com entidade', 'Outro'].map(kind => <option key={kind}>{kind}</option>)}</select></label>
      <label className="care-field">Data do atendimento<input required type="datetime-local" value={draft.occurred_at} onChange={e => patch('occurred_at', e.target.value)}/></label>
    </div>
    {draft.encounter_type === 'Atendimento com entidade' && <label className="care-field">Entidade<input maxLength={160} value={draft.entity} onChange={e => patch('entity', e.target.value)}/></label>}
    <div className="care-form-pair">
    <label className="care-field">O que foi tratado no atendimento?<textarea aria-label="Anotações internas" aria-describedby="care-record-privacy" rows={3} maxLength={12000} value={draft.private_notes} onChange={e => patch('private_notes', e.target.value)} placeholder="Registre a consulta e o acompanhamento desta pessoa."/><small id="care-record-privacy">Anotação interna. Somente pessoas autorizadas ao prontuário podem ler.</small></label>
    <label className="care-field">Orientações para o consulente<textarea rows={3} maxLength={5000} value={draft.guidance} onChange={e => patch('guidance', e.target.value)} placeholder="O que a pessoa deve fazer após a consulta?"/></label>
    </div>
    <div className="care-form-pair">
    <label className="care-field">Trabalho sugerido (opcional)<input aria-label="Trabalho sugerido (opcional)" list="care-work-suggestions" maxLength={5000} value={draft.suggested_work} onChange={e => patch('suggested_work', e.target.value)} placeholder="Escolha um trabalho cadastrado ou escreva a sugestão."/><datalist id="care-work-suggestions">{services.filter(s => s.active).map(s => <option key={s.id} value={s.name}/>)}</datalist><small>A sugestão fica no histórico. A autorização e os materiais são registrados depois.</small></label>
    {canCharge && !draft.appointment_id && <label className="care-field">Valor da consulta (R$)<input aria-label="Valor da consulta (R$)" inputMode="decimal" placeholder="Sem cobrança" value={draft.amount} onChange={e => patch('amount', e.target.value)}/><small>Fica a receber. Depois de receber, registre o pagamento na ficha.</small></label>}
    </div>
    {draft.appointment_id && <p className="care-hint">Vinculado a um horário da agenda. A cobrança já existente é mantida; conclua o horário na agenda após registrar o atendimento.</p>}
    <details className="care-form-extra"><summary>Compartilhar orientações no portal (opcional)</summary><div><label className="care-checkbox"><input type="checkbox" checked={draft.shared} onChange={e => patch('shared', e.target.checked)}/>Publicar somente as orientações para o consulente</label><p>As anotações internas e os trabalhos sugeridos ficam restritos à equipe.</p></div></details>
    <footer className="care-dialog-actions"><button type="submit" className="care-button" disabled={busy}>{busy ? 'Salvando atendimento…' : 'Salvar atendimento'}</button></footer>
  </form>;
}
