import {Check, PackageCheck} from 'lucide-react';
import type {CareOperation} from './CareOperationDialog';
type Row = Record<string, any>;
const money = (value: unknown) => (Number(value || 0) / 100).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
const labels: Record<string, string> = {draft: 'Aguardando confirmação', sent: 'Aguardando autorização', approved: 'Autorizado', executing: 'Em andamento', completed: 'Concluído', cancelled: 'Cancelado', superseded: 'Versão anterior', rejected: 'Recusado', expired: 'Expirado'};
export function CareWorks({quotes, stock, canManage, busy, paidQuoteIds = [], onOperation, onRun}: {quotes: Row[]; stock: Row[]; canManage: boolean; busy: boolean; paidQuoteIds?: string[]; onOperation: (op: CareOperation) => void; onRun: (action: string, input: Row, message: string) => Promise<boolean>}) {
  return <div className="care-work-list">{quotes.map(work => <article className="care-work" key={work.id}>
    <header><div><h4>{work.items?.map((i: Row) => i.name).join(', ') || 'Trabalho'}</h4><span>{money(work.total_cents)}</span></div><span className={`care-badge status-${work.status}`}>{labels[work.status] || work.status}</span></header>
    {work.guidance && <p className="care-preserve">{work.guidance}</p>}
    {work.materials?.length > 0 && <details className="care-work-materials"><summary>{work.materials.length} material(is) {['approved', 'executing'].includes(work.status) ? 'reservado(s)' : work.status === 'completed' ? 'previsto(s) na autorização' : 'previsto(s)'}</summary><ul>{work.materials.map((m: Row, i: number) => <li key={i}>{m.name || stock.find(s => s.id === m.item_id)?.name || 'Material'} <span>{(m.quantity_milli / 1000).toLocaleString('pt-BR')} {stock.find(s => s.id === m.item_id)?.unit}</span></li>)}</ul></details>}
    {['draft', 'sent'].includes(work.status) && <p className="care-work-help">Confirme com o consulente para reservar os materiais e gerar o valor a receber.</p>}
    {work.status === 'approved' && <p className="care-work-help">Materiais reservados. Ao concluir, confira o que foi realmente utilizado.</p>}
    {canManage && <div className="care-actions">
      {['draft', 'sent'].includes(work.status) && <><button type="button" className="care-button" disabled={busy} onClick={() => onOperation({action: 'quote.accept_in_person', title: 'Confirmar autorização do trabalho', input: work})}><Check size={15}/>Confirmar autorização</button><button type="button" disabled={busy} onClick={() => onOperation({action: 'quote.save', title: 'Editar trabalho', input: work})}>Editar trabalho</button></>}
      {work.status === 'approved' && <button type="button" disabled={busy} onClick={() => void onRun('quote.start', {id: work.id, version: work.version}, 'Trabalho iniciado.')}>Iniciar trabalho</button>}
      {['approved', 'executing'].includes(work.status) && <button type="button" className="care-button" disabled={busy} onClick={() => onOperation({action: 'quote.complete', title: 'Concluir trabalho e conferir materiais', input: {id: work.id, version: work.version, consumption: work.materials || []}})}><PackageCheck size={16}/>Concluir trabalho</button>}
      {['draft', 'sent', 'approved'].includes(work.status) && !paidQuoteIds.includes(work.id) && <button type="button" className="care-text-button" disabled={busy} onClick={() => onOperation({action: 'quote.cancel', title: 'Cancelar trabalho', input: work})}>Cancelar trabalho</button>}
      {work.status === 'completed' && <button type="button" className="care-text-button" disabled={busy} onClick={() => onOperation({action: 'stock.correct', title: 'Corrigir materiais utilizados', input: {quote_id: work.id, consumption: []}})}>Corrigir consumo</button>}
    </div>}
    {canManage && work.status === 'draft' && <details className="care-work-materials"><summary>Compartilhar no portal (opcional)</summary><p>Use se o consulente já possui acesso ao portal.</p><button type="button" disabled={busy} onClick={() => void onRun('quote.send', {id: work.id, version: work.version}, 'Trabalho enviado para autorização no portal.')}>Enviar para autorização online</button></details>}
    {canManage && ['draft', 'sent', 'approved'].includes(work.status) && paidQuoteIds.includes(work.id) && <p className="care-work-help">Para cancelar, o financeiro precisa registrar o tratamento do valor recebido em Pagamentos.</p>}
    <small className="care-work-version">Versão {work.version}{work.acceptance_method === 'presencial' ? ' · autorização registrada pela equipe' : work.acceptance_method === 'portal' ? ' · autorizado pelo consulente no portal' : ''}</small>
  </article>)}</div>;
}
