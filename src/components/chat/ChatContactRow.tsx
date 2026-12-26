import { Lock } from 'lucide-react';
import type { ChatContact } from '../../lib/chatTypes';
import { cn } from '../../lib/utils';
import Avatar from '../Avatar';

type ChatContactRowProps = {
  contact: ChatContact;
  unread?: number;
  disabled?: boolean;
  onClick: () => void;
  avatarSize?: 'sm' | 'md';
};

export function ChatContactRow({
  contact,
  unread = 0,
  disabled = false,
  onClick,
  avatarSize = 'md',
}: ChatContactRowProps) {
  const canChat = contact.canChat !== false && !!contact.userId;
  const avatarClass = avatarSize === 'sm' ? 'h-8 w-8 text-xs' : 'h-10 w-10 text-sm';

  const handleClick = () => {
    if (!canChat) {
      const registro = contact.matricula ? ` Registro: ${contact.matricula}.` : '';
      alert(
        `${contact.nome} ainda não entrou no app.${registro} Peça para acessar axecloud.com.br/entrar → Membro → Registro e senha enviada pela zeladoria. No app: giras, mensalidade, obrigações, recados e chat. Guia: axecloud.com.br/instrucoes/membro`,
      );
      return;
    }
    onClick();
  };

  return (
    <button
      type="button"
      disabled={disabled && canChat}
      onClick={handleClick}
      className={cn(
        'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
        canChat
          ? 'hover:bg-[#FAF7F2]'
          : 'cursor-pointer opacity-80 hover:bg-[#FAF7F2]/60',
        disabled && canChat && 'disabled:opacity-50',
      )}
    >
      <Avatar
        src={contact.fotoUrl}
        name={contact.nome}
        shape="circle"
        textSize={avatarSize === 'sm' ? 'text-[10px]' : 'text-xs'}
        className={cn('shrink-0 border border-[#E6DFD3]', avatarClass)}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-[#17251D]">{contact.nome}</p>
        {canChat ? (
          contact.cargo ? (
            <p className="truncate text-[10px] text-[#59655E]">{contact.cargo}</p>
          ) : null
        ) : (
          <p className="truncate text-[10px] font-semibold text-[#8F630E]">
            Sem login no app
            {contact.matricula ? ` · ${contact.matricula}` : ''}
          </p>
        )}
      </div>
      {!canChat ? (
        <Lock className="h-4 w-4 shrink-0 text-[#8A958E]" aria-hidden />
      ) : unread > 0 ? (
        <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#1F5942] px-1.5 text-[10px] font-black text-white">
          {unread > 99 ? '99+' : unread}
        </span>
      ) : null}
    </button>
  );
}
