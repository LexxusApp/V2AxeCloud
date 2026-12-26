import {useEffect, useRef} from 'react';
import {LockKeyhole} from 'lucide-react';
export default function Radar(){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal()},[]);
  return <dialog ref={dialog} onClose={()=>location.replace('/dashboard?space=manager#dashboard')} style={{margin:'auto',border:0,padding:28,borderRadius:16,maxWidth:'min(420px,90vw)',color:'#102f24'}}>
    <LockKeyhole/><h2>Radar em atualização</h2>
    <p>O acesso está suspenso enquanto preparamos a nova Presença pública para 2027. Os perfis já publicados permanecem disponíveis.</p>
    <button onClick={()=>dialog.current?.close()}>Voltar ao início</button>
  </dialog>
}
