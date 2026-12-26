import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, LockKeyhole, MoreVertical, Pencil, ShieldCheck, UsersRound, X } from 'lucide-react';
import './permissions-guide.css';

const titles = ['Abra a lista de Filhos de Santo', 'Clique nos três pontos do membro', 'Escolha Conceder acesso de gestão', 'Defina o nível de cada área', 'Salve e confira o acesso'];
export default function PermissionsGuide({ userId, tenantId, enabled, requestId = 0, onChooseMember }: {
  userId: string; tenantId: string; enabled: boolean; requestId?: number; onChooseMember: () => void;
}) {
  const [open, setOpen] = useState(false), [step, setStep] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null), opener = useRef<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement>(null);
  // O guia só abre pelo comando explícito de Configurações.
  const handledRequest = useRef(requestId);
  useEffect(() => {
    setOpen(false);
  }, [userId, tenantId, enabled]);

  useEffect(() => {
    if (!enabled || !requestId || handledRequest.current === requestId) return;
    handledRequest.current = requestId;
    setStep(0); setOpen(true);
  }, [requestId, enabled, userId, tenantId]);

  useEffect(() => { if (open) { if (body.current) body.current.scrollTop = 0; heading.current?.focus({ preventScroll: true }); } }, [step, open]);
  function close() {
    setOpen(false);
  }
  if (!enabled) return null;

  return <Dialog.Root open={open} onOpenChange={next => { if (!next) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="permissions-guide-overlay" />
      <Dialog.Content className="permissions-guide-dialog"
        onOpenAutoFocus={event => { event.preventDefault(); opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; heading.current?.focus({ preventScroll: true }); }}
        onCloseAutoFocus={event => { event.preventDefault(); if (opener.current?.isConnected) opener.current.focus({ preventScroll: true }); else document.querySelector<HTMLElement>('#main-content h1')?.focus({ preventScroll: true }); }}>
        <header className="permissions-guide-header">
          <span className="permissions-guide-new"><ShieldCheck size={15} aria-hidden="true" />Novo no AxéCloud</span>
          <Dialog.Close asChild><button type="button" className="permissions-guide-close" aria-label="Fechar tutorial de permissões"><X size={20} /></button></Dialog.Close>
          <Dialog.Title>Compartilhe a gestão da casa</Dialog.Title>
          <Dialog.Description>Escolha quem pode ajudar e libere somente as áreas necessárias.</Dialog.Description>
          <div className="permissions-guide-progress" aria-hidden="true">{titles.map((title, index) => <span key={title} className={index <= step ? 'complete' : ''} />)}</div>
        </header>
        <div ref={body} className="permissions-guide-body">
          <p className="permissions-guide-step" role="status">Passo {step + 1} de {titles.length}</p>
          <h3 ref={heading} tabIndex={-1}>{titles[step]}</h3>
          {step === 0 && <>
            <p>No menu lateral, clique em <strong>Casa</strong>. Em seguida, clique em <strong>Filhos de Santo</strong> para abrir a lista de membros.</p>
            <div className="permissions-guide-path"><UsersRound size={24} aria-hidden="true" /><span>Casa<ArrowRight size={14} aria-hidden="true" /><strong>Filhos de Santo</strong></span></div>
            <p className="permissions-guide-note">Use a busca para localizar a pessoa pelo nome. Escolha um membro ativo e de confiança da sua casa.</p>
          </>}
          {step === 1 && <>
            <p>Encontre a linha do membro escolhido. No <strong>canto direito dessa linha</strong>, clique no botão com <strong>três pontos na vertical (⋮)</strong>.</p>
            <div className="permissions-guide-path"><MoreVertical size={28} aria-hidden="true" /><span>Três pontos (⋮)<ArrowRight size={14} aria-hidden="true" /><strong>Menu de ações</strong></span></div>
            <p className="permissions-guide-note">Esse botão abre as ações daquele membro. Confira se está na linha da pessoa certa antes de continuar.</p>
          </>}
          {step === 2 && <>
            <p>No menu que abriu, clique em <strong>Conceder acesso de gestão</strong>. Isso abre a janela onde você escolhe as permissões.</p>
            <div className="permissions-guide-path"><ShieldCheck size={24} aria-hidden="true" /><span><strong>Conceder acesso de gestão</strong></span></div>
            <p className="permissions-guide-note">Se o membro já possui acesso de gestão, escolha <strong>Editar permissões</strong>. A opção <strong>Enviar acesso</strong> serve para enviar os dados de login.</p>
          </>}
          {step === 3 && <>
            <p>Na janela de permissões, escolha <strong>pelo menos uma área</strong> com Visualizar ou Gerenciar. Deixe Sem acesso nas áreas que não deseja liberar.</p>
            <ul className="permissions-guide-levels">
              <li><LockKeyhole size={19} aria-hidden="true" /><div><strong>Sem acesso</strong><span>A área fica indisponível na Gestão da Casa.</span></div></li>
              <li><Eye size={19} aria-hidden="true" /><div><strong>Visualizar</strong><span>Pode consultar os dados, sem fazer alterações.</span></div></li>
              <li><Pencil size={19} aria-hidden="true" /><div><strong>Gerenciar</strong><span>Pode consultar e fazer alterações nessa área.</span></div></li>
            </ul>
            <p className="permissions-guide-note" style={{ marginTop: 14 }}>Exemplo: Giras em <strong>Gerenciar</strong> e Financeiro em <strong>Visualizar</strong>. Libere somente as áreas necessárias.</p>
          </>}
          {step === 4 && <>
            <p>Depois de escolher os níveis, clique em <strong>Conceder acesso</strong>, na parte inferior da janela. Para um acesso que já existia, clique em <strong>Salvar alterações</strong>.</p>
            <div className="permissions-guide-path"><CheckCircle2 size={24} aria-hidden="true" /><span>O membro acessa pelo botão <strong>Gestão da Casa</strong> no próprio login.</span></div>
            <p className="permissions-guide-note">Para mudar depois, volte à lista e use <strong>⋮ → Editar permissões</strong>. Para remover, clique em <strong>Revogar acesso</strong> nessa janela e confirme. O cadastro do membro continua preservado.</p>
            <p className="permissions-guide-owner"><ShieldCheck size={17} aria-hidden="true" />Assinatura do AxéCloud, titularidade e concessão de permissões continuam exclusivas do titular.</p>
          </>}
        </div>
        <footer className="permissions-guide-footer">
          <div className="permissions-guide-actions">
            <button type="button" className="permissions-guide-later" onClick={close}>Fechar</button>
            {step > 0 && <button type="button" className="permissions-guide-back" onClick={() => setStep(value => value - 1)}><ArrowLeft size={16} aria-hidden="true" />Voltar</button>}
            <button type="button" className="permissions-guide-next" onClick={() => { if (step < titles.length - 1) setStep(value => value + 1); else { close(); onChooseMember(); } }}>
              {step === titles.length - 1 ? 'Ir para Filhos de Santo' : 'Próximo'}<ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
