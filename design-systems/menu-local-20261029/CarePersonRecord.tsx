import {Archive, ArchiveRestore, ArrowLeft, BookOpen, Plus, UserRound, Wallet} from 'lucide-react';
import {CareWorks} from './CareWorks';
import type {CareOperation} from './CareOperationDialog';
type Row = Record<string, any>;
const money = (value: unknown) => (Number(value || 0) / 100).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
const date = (value: string, time = false) => value ? new Intl.DateTimeFormat('pt-BR', {dateStyle: 'short', ...(time ? {timeStyle: 'short'} : {}), timeZone: 'America/Sao_Paulo'}).format(new Date(value.length === 10 ? value + 'T12:00:00-03:00' : value)) : 'Não informado';
const chargeStatus: Record<string, string> = {pending: 'A receber', paid: 'Recebido', cancelled: 'Cancelado', refunded: 'Devolvido', credit_retained: 'Crédito mantido'};
export function CarePayments({charges, caps, busy, onOperation}: {charges: Row[]; caps: Row; busy: boolean; onOperation: (op: CareOperation) => void}) {
  if (!caps.finance) return null;
  const pending = charges.filter(c => c.status === 'pending');
  return <section className="care-card care-person-payments care-card-payment"><h3><Wallet size={18}/>Pagamentos</h3>
    <p>{pending.length ? <><strong>{money(pending.reduce((sum, c) => sum + Number(c.amount_cents), 0))}</strong> a receber</> : charges.length ? 'Sem valores a receber.' : 'Sem cobranças registradas.'}</p>
    {charges.length > 0 && <p className="care-payment-hint">O valor entra no financeiro quando o recebimento é confirmado.</p>}
    {charges.map(charge => <article key={charge.id}><div><strong>{money(charge.amount_cents)}</strong><small>{charge.quote_id ? 'Trabalho' : 'Consulta'} · {chargeStatus[charge.status] || charge.status}</small></div>
      {caps.finance_manage && <div className="care-actions">
        {charge.status === 'pending' && <><button type="button" className="care-quiet-button" disabled={busy} onClick={() => onOperation({action: 'charge.receive', title: 'Registrar pagamento', input: charge})}>Registrar pagamento</button><button type="button" className="care-text-button" disabled={busy} onClick={() => onOperation({action: 'charge.cancel', title: 'Cancelar cobrança', input: charge})}>Cancelar cobrança</button></>}
        {charge.status === 'paid' && <button type="button" className="care-text-button" disabled={busy} onClick={() => onOperation({action: 'charge.refund', title: 'Tratar cancelamento do pagamento', input: charge})}>Tratar cancelamento</button>}
      </div>}
    </article>)}
  </section>;
}
export function CarePersonRecord({person, notes, quotes, charges, stock, caps, busy, loadingNotes, notesError, onRetry, onBack, onRegister, onEdit, onLink, onQuote, onOperation, onRun}: {
  person: Row; notes: Row[]; quotes: Row[]; charges: Row[]; stock: Row[]; caps: Row; busy: boolean; loadingNotes: boolean; notesError: string;
  onRetry: () => void; onBack: () => void; onRegister: () => void; onEdit: () => void; onLink: () => void; onQuote: (note?: Row) => void;
  onOperation: (op: CareOperation) => void; onRun: (action: string, input: Row, message: string) => Promise<boolean>;
}) {
  return <section className="care-person-record">
    <button className="care-back" type="button" onClick={onBack}><ArrowLeft size={16}/>Voltar aos consulentes</button>
    <header className="care-person-header"><div className="care-person-identity"><span className="care-avatar"><UserRound size={25}/></span><div><h2>{person.name}</h2><p>{person.active===false?'Cadastro arquivado':'Ficha do consulente'}</p></div></div>
      {caps.records_manage && person.active!==false && <button type="button" className="care-button" disabled={busy} onClick={onRegister}><Plus size={17}/>Registrar atendimento</button>}
    </header>
    <div className="care-person-columns"><div className="care-person-main">
      <section className="care-card care-card-encounter"><div className="care-section-head"><div><h3>Histórico de atendimentos</h3><p>Consultas, orientações e trabalhos sugeridos, do mais recente para o mais antigo.</p></div></div>
        {!caps.records ? <p className="care-hint">Você precisa de autorização para consultar o prontuário.</p> : loadingNotes ? <p role="status">Carregando histórico…</p> : notesError ? <div className="care-alert" role="alert"><p>{notesError}</p><button type="button" onClick={onRetry}>Tentar novamente</button></div> : !notes.length ? <div className="care-record-empty"><h4>Como foi o primeiro atendimento?</h4><p>Registre a consulta, as orientações e o que precisa ser acompanhado na próxima visita.</p>{caps.records_manage && person.active!==false && <button type="button" className="care-quiet-button" onClick={onRegister}>Registrar primeiro atendimento</button>}</div> : <ol className="care-timeline">
          {[...notes].sort((a, b) => String(b.occurred_at || b.created_at).localeCompare(String(a.occurred_at || a.created_at))).map(note => <li key={note.id}>
            <header><div><h4>{note.encounter_type || 'Atendimento'}{note.entity ? ` com ${note.entity}` : ''}</h4><time>{date(note.occurred_at || note.created_at, true)}</time></div>{caps.records_manage && person.active!==false && <button type="button" className="care-text-button" onClick={() => onOperation({action: 'note.save', title: 'Editar atendimento', input: note})}>Editar registro</button>}</header>
            {note.private_notes && <section><b>Anotações internas</b><p>{note.private_notes}</p></section>}
            {note.guidance && <section><b>Orientações para o consulente</b><p>{note.guidance}</p>{note.shared && <small>Orientações compartilhadas no portal</small>}</section>}
            {note.suggested_work && <section className="care-suggested-work"><b>Trabalho sugerido</b><p>{note.suggested_work}</p>{caps.manage && person.active!==false && <button type="button" className="care-quiet-button" onClick={() => onQuote(note)}>Adicionar este trabalho</button>}</section>}
          </li>)}
        </ol>}
      </section>
      <section className="care-card care-card-work"><div className="care-section-head"><div><h3>Trabalhos do consulente</h3><p>Acompanhe a autorização, os materiais e a conclusão.</p></div>{caps.manage && person.active!==false && <button type="button" className="care-quiet-button" onClick={() => onQuote()}><Plus size={15}/>Adicionar trabalho</button>}</div>
        {quotes.length ? <CareWorks quotes={quotes} stock={stock} paidQuoteIds={charges.filter(c => c.status === 'paid' && c.quote_id).map(c => c.quote_id)} canManage={!!caps.manage&&person.active!==false} busy={busy} onOperation={onOperation} onRun={onRun}/> : <p className="care-empty-line">Nenhum trabalho registrado. Adicione quando houver uma indicação para esta pessoa.</p>}
      </section>
    </div><aside className="care-person-aside">
      <section className="care-card care-card-people"><div className="care-section-head"><h3>Dados do consulente</h3>{caps.manage && <button type="button" className="care-text-button" onClick={onEdit}>Editar cadastro</button>}</div>
        <dl className="care-details">{[['Nascimento', date(person.birth_date)], ['Cidade', person.city], ['Telefone', person.phone], ['E-mail', person.email]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Não informado'}</dd></div>)}</dl>
        {caps.owner && person.active!==false && <details className="care-form-extra"><summary>Acesso online (opcional)</summary><p>O cadastro e o histórico funcionam sem portal.</p><button type="button" className="care-quiet-button" onClick={onLink}>Vincular WhatsApp ao portal</button></details>}
        {caps.manage&&<div className="care-person-status-action"><button type="button" className={person.active===false?'care-quiet-button':'care-danger-button'} disabled={busy} onClick={()=>onOperation({action:'person.save',title:person.active===false?'Restaurar consulente':'Remover consulente',input:{...person,active:person.active===false,status_change:person.active===false?'restore':'archive'}})}>{person.active===false?<ArchiveRestore size={16}/>:<Archive size={16}/>} {person.active===false?'Restaurar consulente':'Remover consulente'}</button><small>{person.active===false?'Restaurar permite registrar novos atendimentos.':'Remove da lista de ativos e preserva o histórico.'}</small>
          {caps.owner && person.active===false && <button type="button" className="care-danger-button" disabled={busy} onClick={() => onOperation({action:'person.save',title:'Excluir cadastro',input:{id:person.id,name:person.name,version:person.version,status_change:'delete'}})}>Excluir cadastro</button>}
        </div>}
      </section>
      <CarePayments charges={charges} caps={caps} busy={busy} onOperation={onOperation}/>
    </aside></div>
  </section>;
}
