import { useRef, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import './workflows.css';

export function WorkflowDialog({ open, onOpenChange, title, description, children, contentClassName, focusFirst=false }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description: string; children: ReactNode; contentClassName?: string; focusFirst?:boolean }) {
  const opener = useRef<HTMLElement | null>(null);
  const content=useRef<HTMLDivElement|null>(null);
  return <Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content ref={content} className={["dialog wf-dialog", contentClassName].filter(Boolean).join(" ")} onOpenAutoFocus={e => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; if(focusFirst)e.preventDefault(); if(focusFirst)(content.current?.querySelector<HTMLElement>('form input:not([disabled]),form select:not([disabled]),form textarea:not([disabled])')||content.current)?.focus(); }} onCloseAutoFocus={e => { e.preventDefault(); if (opener.current?.isConnected) opener.current.focus(); else document.querySelector<HTMLElement>('#main-content h1')?.focus(); }}><div className="dialog-heading"><Dialog.Title>{title}</Dialog.Title><Dialog.Close asChild><button className="icon-button" aria-label="Fechar janela"><X size={20} /></button></Dialog.Close></div><Dialog.Description>{description}</Dialog.Description>{children}</Dialog.Content></Dialog.Portal></Dialog.Root>;
}
export function WorkflowEmpty({ title, text }: { title: string; text: string }) { return <div className="wf-empty"><h3>{title}</h3><p>{text}</p></div>; }
export const textMatch = (text: string, query: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(query.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim());
