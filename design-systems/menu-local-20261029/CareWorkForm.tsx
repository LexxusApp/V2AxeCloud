import {useState, type FormEvent} from 'react';
import {Plus, Trash2} from 'lucide-react';
import {parseCareMoney} from '../../lib/care';
type Row = Record<string, any>;
const currency = (cents: number) => (cents / 100).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
export function CareWorkForm({person, suggestion = '', appointmentId = '', services, stock, busy, onSave}: {
  person: Row; suggestion?: string; appointmentId?: string; services: Row[]; stock: Row[]; busy: boolean; onSave: (input: Row) => Promise<boolean>;
}) {
  const match = services.find(s => s.active && s.name === suggestion);
  const [name, setName] = useState(suggestion);
  const [price, setPrice] = useState(match?.price_cents ? String(match.price_cents / 100).replace('.', ',') : '');
  const [quantity, setQuantity] = useState('1');
  const [guidance, setGuidance] = useState(match?.description || '');
  const [expires, setExpires] = useState('');
  const [materials, setMaterials] = useState<Row[]>(match?.materials?.map((m: Row) => ({...m})) || []);
  const [model, setModel] = useState(match?.id || '');
  const [error, setError] = useState('');
  const cents = price.trim() ? parseCareMoney(price) : 0;
  const count = Number(quantity.replace(',', '.'));
  function selectModel(value: string) {
    setModel(value);
    const service = services.find(s => s.id === value);
    if (!service) return;
    setQuantity('1'); setName(service.name); setPrice(service.price_cents == null ? '' : String(service.price_cents / 100).replace('.', ','));
    setGuidance(service.description || ''); setMaterials((service.materials || []).map((m: Row) => ({...m})));
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    if (name.trim().length < 2 || !Number.isFinite(count) || count <= 0 || !Number.isSafeInteger(cents) || cents < 0) return setError('Confira o nome do trabalho, a quantidade e o valor.');
    if (materials.some(m => !m.item_id || !Number.isSafeInteger(m.quantity_milli) || m.quantity_milli <= 0)) return setError('Escolha os materiais e informe quantidades maiores que zero.');
    await onSave({person_id: person.id, appointment_id: appointmentId || null, guidance, expires_at: expires ? `${expires}T23:59:59-03:00` : null,
      items: [{name: name.trim(), quantity: count, unit_price_cents: cents}], materials: materials.map(m => ({item_id: m.item_id, quantity_milli: m.quantity_milli}))});
  }
  return <form className="care-form" onSubmit={submit}>
    <p className="care-context">Consulente: <strong>{person.name}</strong></p>
    {services.some(s => s.active) && <label className="care-field">Trabalho cadastrado (opcional)<select aria-label="Trabalho cadastrado (opcional)" value={model} onChange={e => selectModel(e.target.value)}><option value="">Preencher manualmente</option>{services.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select><small>Ao escolher, o valor e os materiais são preenchidos abaixo.</small></label>}
    <div className="care-form-pair care-form-work-price"><label className="care-field">Nome do trabalho<input required minLength={2} maxLength={160} value={name} onChange={e => setName(e.target.value)}/></label>
    <label className="care-field">Quantidade<input required inputMode="decimal" value={quantity} onChange={e => { const next = Number(e.target.value.replace(',', '.')); if (Number.isFinite(next) && next > 0 && Number.isFinite(count) && count > 0) setMaterials(old => old.map(m => ({...m, quantity_milli: Math.max(1, Math.round(m.quantity_milli * next / count))}))); setQuantity(e.target.value); }}/></label><label className="care-field">Valor unitário (R$)<input inputMode="decimal" placeholder="Sem cobrança" value={price} onChange={e => setPrice(e.target.value)}/></label></div>
    <label className="care-field">Orientações sobre o trabalho<textarea rows={2} maxLength={4000} value={guidance} onChange={e => setGuidance(e.target.value)}/></label>
    <fieldset className="care-material-editor"><legend>Materiais do almoxarifado</legend>
      {!materials.length && <p>Se o trabalho usar materiais da casa, adicione aqui.</p>}
      {materials.map((material, index) => <div className="care-material-row" key={index}>
        <label className="care-field">Material<select aria-label="Material" required value={material.item_id} onChange={e => setMaterials(old => old.map((m, i) => i === index ? {...m, item_id: e.target.value} : m))}><option value="">Escolha um material</option>{stock.map(s => <option key={s.id} value={s.id}>{s.name} · {(s.available_milli / 1000).toLocaleString('pt-BR')} {s.unit} disponíveis</option>)}</select></label>
        <label className="care-field">Quantidade<input type="number" required min="0.001" step="0.001" value={material.quantity_milli / 1000} onChange={e => setMaterials(old => old.map((m, i) => i === index ? {...m, quantity_milli: Math.round(Number(e.target.value) * 1000)} : m))}/></label>
        <button type="button" className="care-icon-button" aria-label={`Remover material ${index + 1}`} onClick={() => setMaterials(old => old.filter((_, i) => i !== index))}><Trash2 size={16}/></button>
      </div>)}
      <button type="button" className="care-quiet-button" disabled={!stock.length} onClick={() => setMaterials(old => [...old, {item_id: '', quantity_milli: 1000}])}><Plus size={15}/>Adicionar material</button>
      {!stock.length && <small>Nenhum item disponível no almoxarifado.</small>}
    </fieldset>
    <details className="care-form-extra"><summary>Definir validade do valor combinado</summary><label className="care-field">Válido até<input type="date" value={expires} onChange={e => setExpires(e.target.value)}/></label></details>
    <p className="care-quote-total">Total do trabalho <strong>{Number.isFinite(cents * count) ? currency(cents * count) : 'Confira o valor'}</strong></p>
    <p>Depois de salvar, confirme a autorização do consulente. Os materiais serão reservados e o valor ficará a receber.</p>
    {error && <p className="care-alert" role="alert">{error}</p>}
    <footer className="care-dialog-actions"><button className="care-button" type="submit" disabled={busy}>{busy ? 'Salvando…' : 'Salvar trabalho'}</button></footer>
  </form>;
}
