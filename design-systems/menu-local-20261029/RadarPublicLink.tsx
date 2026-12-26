import {useEffect, useRef, useState} from 'react';
import {Check, Copy, ExternalLink, Link2, Share2} from 'lucide-react';
import {radarPublicLink} from './radarPublicUrl';
import './radar-public-link.css';

export default function RadarPublicLink({path, published, name, onVisibility}: {
  path?: string | null; published: boolean; name: string; onVisibility: () => void;
}) {
  const url=radarPublicLink(path),input=useRef<HTMLInputElement>(null),active=useRef(url);
  active.current=url;
  const [feedback,setFeedback]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{setFeedback('');setError('');},[url,published]);
  async function copy(){
    if(!url)return;
    await navigator.clipboard.writeText(url);
    if(active.current===url)setFeedback('Link copiado. Agora é só colar onde quiser divulgar.');
  }
  async function act(share=false){
    if(!url||busy)return;
    setBusy(true);setFeedback('');setError('');
    try{
      if(share&&typeof navigator.share==='function'){
        await navigator.share({title:`${name} | AxéCloud`,text:`Conheça ${name}.`,url});
      }else await copy();
    }catch(reason){
      if(active.current!==url)return;
      if((reason as {name?:string})?.name==='AbortError')return;
      if(share){try{await copy();return;}catch{/* The visible field remains available for manual copying. */}}
      input.current?.focus();input.current?.select();
      setError('Não foi possível copiar automaticamente. Selecione o endereço acima e copie pelo seu aparelho.');
    }finally{setBusy(false);}
  }
  return <section className="radar-public-link" aria-labelledby="radar-public-link-title">
    <div className="radar-public-link-heading"><span className="radar-public-link-icon"><Link2 size={21} aria-hidden="true"/></span><div>
      <h2 id="radar-public-link-title">Divulgue o seu terreiro</h2>
      <p>{!url?'O link público aparecerá aqui quando o cadastro do perfil estiver disponível.':published?'Seu perfil já está publicado. Compartilhe este endereço com as pessoas.':'Seu perfil está oculto. Ative a visibilidade para compartilhar com visitantes.'}</p>
    </div></div>
    {url&&published&&<>
      <label className="radar-public-link-field"><span>Link público do terreiro</span><input ref={input} readOnly value={url} onFocus={event=>event.currentTarget.select()} spellCheck={false}/></label>
      <div className="radar-public-link-actions">
        <button type="button" className="radar-public-link-primary" disabled={busy} onClick={()=>void act()}>{feedback?<Check size={17} aria-hidden="true"/>:<Copy size={17} aria-hidden="true"/>}Copiar link</button>
        <button type="button" disabled={busy} onClick={()=>void act(true)}><Share2 size={17} aria-hidden="true"/>Compartilhar</button>
        <a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={17} aria-hidden="true"/>Abrir perfil público</a>
      </div>
      <p className="radar-public-link-note">Quem receber o link pode abrir o perfil sem entrar no sistema.</p>
    </>}
    {url&&!published&&<button type="button" onClick={onVisibility}>Configurar visibilidade</button>}
    {feedback&&<p className="radar-public-link-feedback" role="status">{feedback}</p>}
    {error&&<p className="radar-public-link-error" role="alert">{error}</p>}
  </section>;
}
