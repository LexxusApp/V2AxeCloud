import {useEffect,useState} from 'react';
import {authFetch} from '../../lib/authenticatedFetch';
import {isMercadoPagoPilot} from '../../../lib/mercadoPagoMonthly';
import MercadoPagoBrand from './MercadoPagoBrand';
import {CheckCircle2} from 'lucide-react';
import './mercado-pago.css';
export function useMercadoPagoConnection(tenantId?:string){
  const [state,setState]=useState<any>(null);
  useEffect(()=>{
    setState(null);if(!isMercadoPagoPilot(tenantId))return;
    const controller=new AbortController();
    authFetch(`/api/v1/mercadopago/connection?tenant_id=${encodeURIComponent(tenantId!)}`,{signal:controller.signal})
      .then(async response=>{const data=await response.json();if(!response.ok)throw Error(data.error);if(!controller.signal.aborted)setState(data);})
      .catch(()=>{if(!controller.signal.aborted)setState({error:true});});
    return ()=>controller.abort();
  },[tenantId]);
  return state;
}
export default function MercadoPagoConnection({tenantId}:{tenantId:string}){
  const state=useMercadoPagoConnection(tenantId),[busy,setBusy]=useState(false),[error,setError]=useState('');
  if(!isMercadoPagoPilot(tenantId)||state?.owner===false)return null;
  async function connect(){
    if(busy)return;setBusy(true);setError('');
    try{const response=await authFetch('/api/v1/mercadopago/oauth/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenant_id:tenantId})});
      const data=await response.json();if(!response.ok)throw Error(data.error);
      const url=new URL(data.url);if(url.origin!=='https://auth.mercadopago.com.br')throw Error('Endereço de autorização inválido.');
      location.assign(url.toString());
    }catch(reason){setError(reason instanceof Error?reason.message:'Não foi possível conectar.');setBusy(false);}
  }
  return <section className="axe-mp-connection" aria-label="Recebimentos pelo Mercado Pago"><div><div className="axe-mp-connection-brand"><MercadoPagoBrand/>{state?.connected&&<span className="axe-mp-connected"><CheckCircle2 size={15}/>Conta conectada</span>}</div><h3>Receba mensalidades com Pix e cartão</h3>
    <p>{state?.connected?'Conta Mercado Pago conectada. Os membros podem pagar as mensalidades por aqui.':'Conecte sua conta Mercado Pago para receber as mensalidades com confirmação automática.'}</p>
    {state?.account&&<small>Conta recebedora: {state.account}. Recebimentos sujeitos às taxas e aos prazos do Mercado Pago.</small>}
    {state?.reviews>0&&<p role="alert">Há {state.reviews} pagamento(s) com estorno, contestação ou divergência que precisam de conciliação.</p>}
    {state?.error&&<p role="alert">Não foi possível consultar a conexão. Recarregue esta página.</p>}
    {state&&!state.error&&!state.configured&&<p>A integração está sendo configurada para esta casa.</p>}
    {error&&<p role="alert">{error}</p>}</div>
    <button type="button" className="axe-mp-button" onClick={()=>void connect()} disabled={!state?.configured||!state?.owner||busy}>{busy?'Abrindo conexão…':state?.connected?'Renovar conexão':'Conectar Mercado Pago'}</button>
  </section>;
}
