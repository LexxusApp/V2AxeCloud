import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CircleAlert,
  Copy,
  LoaderCircle,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import { WorkflowDialog } from './WorkflowUI';
import { centsLabel as money } from './completion';
import { friendlyPaymentStatus, type SubscriptionCycle, type SubscriptionPrice } from './subscription';
import {
  checkRenewalPixStatus,
  createSubscriptionRenewalPix,
  type RenewalPixCharge,
} from './remote/subscriptionPix';
import './subscription-pix.css';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: string;
  cycle: SubscriptionCycle;
  price: SubscriptionPrice;
  recurring: boolean;
  onRefresh: () => Promise<void>;
};

type Phase = 'loading' | 'ready' | 'paid' | 'error' | 'expired';
const isEnded = (value: string) => /expir|cancel|remov|refund|devol/i.test(value);

export function SubscriptionPixDialog({
  open,
  onOpenChange,
  tenantId,
  cycle,
  price,
  onRefresh,
}: Props) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [charge, setCharge] = useState<Extract<RenewalPixCharge, { paid: false }> | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const liveRef = useRef(open);
  liveRef.current = open;
  const generationRef = useRef(0);
  const creationRef = useRef<{ key: string; promise: Promise<RenewalPixCharge> } | null>(null);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const refreshedPaidRef = useRef(false);
  const generatedPixKeyRef = useRef<string | null>(null);


  const generate = useCallback(async (force = false) => {
    if (!tenantId || !(price.pixAvailable ?? price.available)) {
      setPhase('error');
      setError('O Pix está indisponível para este período.');
      return;
    }
    const key = tenantId + ':' + cycle;
    if (!force && generatedPixKeyRef.current === key) {
      return;
    }
    const generation = ++generationRef.current;
    setPhase('loading');
    setCharge(null);
    setError('');
    setStatus('');
    setCopied(false);
    if (force || creationRef.current?.key !== key) {
      creationRef.current = { key, promise: createSubscriptionRenewalPix(tenantId, cycle) };
    }
    try {
      const result = await creationRef.current.promise;
      if (!liveRef.current || generation !== generationRef.current) return;
      generatedPixKeyRef.current = key;
      if (result.paid === true) {
        setPhase('paid');
        if (!refreshedPaidRef.current) {
          refreshedPaidRef.current = true;
          try {
            await onRefreshRef.current();
          } catch {
            setError('Pagamento confirmado. Atualize a assinatura na página.');
          }
        }
        return;
      }
      setCharge(result);
      setStatus(result.status);
      setPhase(isEnded(result.status) ? 'expired' : 'ready');
    } catch (reason) {
      if (!liveRef.current || generation !== generationRef.current) return;
      creationRef.current = null;
      generatedPixKeyRef.current = null;
      setError(reason instanceof Error ? reason.message : 'Não foi possível gerar a cobrança Pix.');
      setPhase('error');
    }
  }, [tenantId, cycle, price.pixAvailable, price.available]);

  useEffect(() => {
    if (!open) return;
    liveRef.current = true;
    void generate();
    return () => {
      liveRef.current = false;
      generationRef.current++;
    };
  }, [open, generate]);

  const verify = useCallback(async (manual = false) => {
    if (!charge || checkingRef.current || !liveRef.current) return;
    checkingRef.current = true;
    if (manual) setChecking(true);
    try {
      const result = await checkRenewalPixStatus(tenantId, charge.txid);
      if (!liveRef.current) return;
      setStatus(result.status);
      if (result.paid) {
        setPhase('paid');
        if (!refreshedPaidRef.current) {
          refreshedPaidRef.current = true;
          try {
            await onRefreshRef.current();
          } catch {
            setError('Pagamento confirmado. Atualize a situação da assinatura na página.');
          }
        }
      } else if (isEnded(result.status)) {
        setPhase('expired');
      } else if (manual) {
        setError('Pagamento ainda não confirmado. Você pode consultar novamente.');
      }
    } catch (reason) {
      if (manual && liveRef.current) setError(reason instanceof Error ? reason.message : 'Não foi possível consultar o Pix.');
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  }, [charge, tenantId]);

  useEffect(() => {
    if (!open || phase !== 'ready' || !charge) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void verify();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [open, phase, charge?.txid, verify]);

  const copy = async () => {
    if (!charge?.copyPaste) return;
    try {
      await navigator.clipboard.writeText(charge.copyPaste);
      setCopied(true);
    } catch {
      setError('Não foi possível copiar automaticamente. Selecione o código abaixo e copie manualmente.');
    }
  };

  return (
    <WorkflowDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Renovar assinatura"
      description="Pague por Pix. A renovação é automática após a confirmação."
      contentClassName="subscription-pix-dialog"
    >
      <div className="subscription-pix-modal">
        <div className="subscription-pix-summary">
          <span className="subscription-pix-icon">
            <Wallet size={19} />
          </span>
          <span>
            <strong>Premium {cycle === 'monthly' ? 'Mensal' : 'Anual'}</strong>
            <small>Renovação por {cycle === 'monthly' ? '30' : '365'} dias</small>
          </span>
          <strong className="subscription-pix-value">{money(price.cents)}</strong>
        </div>

        {phase === 'loading' && (
          <div className="subscription-pix-loading" role="status">
            <LoaderCircle className="subscription-pix-spin" size={30} />
            <strong>Preparando seu Pix seguro…</strong>
            <span>O código é gerado diretamente pelo serviço de pagamentos.</span>
          </div>
        )}

        {phase === 'ready' && charge && (
          <>
            <div className="subscription-pix-body">
              {charge.qrCodeDataUrl && (
                <img
                  className="subscription-pix-qr"
                  src={charge.qrCodeDataUrl}
                  width={140}
                  height={140}
                  alt="QR Code Pix desta cobrança de renovação"
                />
              )}
              <p>Escaneie o QR Code ou copie o código abaixo no seu banco:</p>
              <div className="subscription-pix-copy-row">
                <input
                  type="text"
                  readOnly
                  aria-label="Código Pix Copia e Cola"
                  value={charge.copyPaste}
                  onFocus={(event) => event.currentTarget.select()}
                  className="subscription-pix-input"
                />
                <button
                  type="button"
                  className="wf-button subscription-pix-copy-button"
                  onClick={() => void copy()}
                >
                  <Copy size={15} />
                  {copied ? 'Copiado!' : 'Copiar Pix'}
                </button>
              </div>
            </div>
            <div className="subscription-pix-status" role="status">
              <span className="subscription-pix-pulse" />
              <span>
                <strong>Aguardando pagamento</strong>
                <small>
                  {friendlyPaymentStatus(status)}. A confirmação será consultada automaticamente.
                </small>
              </span>
            </div>
          </>
        )}

        {/* STATUS GERAIS */}
        {phase === 'paid' && (
          <div className="subscription-pix-success" role="status">
            <Check size={33} />
            <strong>Pagamento confirmado!</strong>
            <p>O plano foi renovado e o acesso foi liberado pelo servidor com sucesso.</p>
          </div>
        )}

        {phase === 'expired' && (
          <div className="subscription-pix-info" role="status">
            <CircleAlert size={24} />
            <strong>Esta cobrança foi encerrada.</strong>
            <p>Você pode solicitar um novo código Pix para continuar a renovação.</p>
          </div>
        )}

        {phase === 'error' && (
          <div className="subscription-pix-info" role="alert">
            <CircleAlert size={25} />
            <strong>Não foi possível gerar o Pix.</strong>
            <p>Confira sua conexão e tente novamente.</p>
          </div>
        )}

        {error && <p className="subscription-pix-warning" role="alert">{error}</p>}

        {(phase === 'paid' || ((phase === 'ready' || phase === 'expired' || phase === 'error'))) && (
          <div className="subscription-pix-actions">
            {phase === 'ready' && (
              <button
                className="wf-button secondary"
                disabled={checking}
                onClick={() => void verify(true)}
              >
                <RefreshCw size={15} />
                {checking ? 'Consultando…' : 'Já paguei, verificar'}
              </button>
            )}
            {(phase === 'expired' || phase === 'error') && (
              <button className="wf-button" onClick={() => void generate(true)}>
                <RefreshCw size={15} />
                Gerar Pix novamente
              </button>
            )}
            {phase === 'paid' && (
              <button className="wf-button secondary" onClick={() => onOpenChange(false)}>
                Concluir
              </button>
            )}
          </div>
        )}

        <div className="subscription-pix-secure-badge" style={{ flexDirection: 'row', justifyContent: 'center', gap: 16, textAlign: 'left', paddingTop: 14 }}>
          <img src="data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiPz4KPHN2ZyBpZD0iTGF5ZXJfMiIgZGF0YS1uYW1lPSJMYXllciAyIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMDgwLjEgNjY3LjE2Ij4KICA8ZGVmcz4KICAgIDxzdHlsZT4KICAgICAgLmNscy0xIHsKICAgICAgICBmaWxsOiAjZjM3MDIxOwogICAgICB9CiAgICA8L3N0eWxlPgogIDwvZGVmcz4KICA8ZyBpZD0iTGF5ZXJfMS0yIiBkYXRhLW5hbWU9IkxheWVyIDEiPgogICAgPGcgaWQ9IkxvZ29fRWbDrV9CYW5rX3ZlcnRpY2FsIiBkYXRhLW5hbWU9IkxvZ28gRWbDrSBCYW5rIHZlcnRpY2FsIj4KICAgICAgPGc+CiAgICAgICAgPHBhdGggY2xhc3M9ImNscy0xIiBkPSJNNTgwLjU0LDQ5My45aDIyMi42NXYtODAuOTdoLTIyMi42NWMtMS42My02Ny4yLDQzLjcyLTEwNy42OSwxMDYuMDYtMTA3LjY5LDM0LDAsNjMuMTYsMTIuMTUsODUuMDEsMjcuNTNsNTYuNjgtNjMuOTZjLTQxLjI5LTMwLjc3LTg1LjgyLTQ2Ljk2LTEzOS4yNi00Ni45Ni0xMTcuNCwwLTE5Ny41Niw3Ny43Mi0xOTcuNTYsMTkxLjA4djI0Ni4xNGg4OS4wN1Y0OTMuOVoiLz4KICAgICAgICA8cmVjdCBjbGFzcz0iY2xzLTEiIHg9Ijg5NS40OSIgeT0iMjI5Ljk0IiB3aWR0aD0iODkuMDYiIGhlaWdodD0iNDI5LjEyIi8+CiAgICAgICAgPHBhdGggY2xhc3M9ImNscy0xIiBkPSJNOTEyLjUsMTMxLjE2Yy0xMC41Myw4LjEtMTcuMDEsMTYuMi0xNy4wMSwyOC4zNCwwLDIxLjA1LDIwLjI1LDM3LjI1LDQ2LjE2LDI3LjUzbDEzOC40NS01MS4wMVYwTDkxMi41LDEzMS4xNloiLz4KICAgICAgICA8cGF0aCBjbGFzcz0iY2xzLTEiIGQ9Ik0yMTMuNzUsMjIxLjg1Yy0xMTkuODMsMC0yMTMuNzUsODkuODctMjEzLjc1LDIxOS40MnM5NC43MywyMjUuODksMjIyLjY2LDIyNS44OWM3OS4zNSwwLDE0My4zMS0zOC4wNSwxODUuNDEtOTMuOTJsLTYyLjM0LTUxYy0zMC43Nyw0MC40OC03Mi44Nyw2MS41My0xMjUuNSw2MS41My02OS42MywwLTExNi41OS0zOS42Ny0xMjkuNTUtMTAzLjY0aDI4Ni4zOGMyNy41MiwwLDQzLjk3LTEyLjk1LDQzLjk3LTQ0LjUzQzQyMS4wMywzMzYuODIsMzQ5Ljc4LDIyMS44NSwyMTMuNzUsMjIxLjg1Wk05MC42OCwzOTkuMTZjMTIuOTYtNTguMjksNTkuMTEtOTMuOTIsMTIzLjA3LTkzLjkyczEwNy42OSwzNS42MywxMTUuNzksOTMuOTJIOTAuNjhaIi8+CiAgICAgIDwvZz4KICAgIDwvZz4KICA8L2c+Cjwvc3ZnPg==" alt="" width={48} height={30} style={{ flexShrink: 0, objectFit: 'contain' }} />
          <div style={{ borderLeft: '1px solid #dce5dd', paddingLeft: 16, lineHeight: 1.45 }}>
            <strong style={{ display: 'block', color: '#173b30', fontSize: 14 }}>Pix processado pela Efí Bank</strong>
            {phase === 'ready' && charge && <span style={{ display: 'block', color: '#52675e', fontSize: 12 }}>Confira o valor e o destinatário no app do banco.</span>}
          </div>
        </div>
      </div>
    </WorkflowDialog>
  );
}
