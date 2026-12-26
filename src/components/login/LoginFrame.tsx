import React,{useEffect,useRef,useState} from 'react';
import {motion,useReducedMotion} from 'motion/react';
import {ArrowLeft,ArrowRight,UsersRound,House,Eye,EyeOff,LockKeyhole,CircleHelp,ChevronRight,LoaderCircle,ContactRound,Mail} from 'lucide-react';
import './login.css';

export type AccessRole='membro'|'zelador';
export function LoginFrame({children}:{children:React.ReactNode}){
 return <div className="axe-access"><div className="page">
  <header className="topbar"><a className="brand" href="/" aria-label="AxéCloud, início"><span className="brand-symbol"><img src="/assets/axe-login-20261212/trident.png" alt="" width="26" height="32"/></span><span>AxéCloud</span></a></header>
  <aside className="brand-panel" aria-label="AxéCloud"><img className="panel-image" src="/assets/axe-login-20261212/forest.webp" alt=""/>
   <a className="brand panel-brand" href="/"><span className="brand-symbol"><img src="/assets/axe-login-20261212/trident.png" alt="" width="26" height="32"/></span><span>AxéCloud</span></a>
   <div className="panel-content"><div className="panel-introduction"><h2>Entre.<br/>Sinta-se em casa.</h2><p>Este espaço também é seu. Acompanhe os encontros, receba os recados e cuide da rotina da sua casa de axé, junto de quem caminha com você.</p></div></div>
   <p className="panel-footer">Com respeito à sua casa, à sua história e ao seu axé.</p>
  </aside>
  <main className="main">{children}</main>
  <footer className="footer"><LockKeyhole size={13} aria-hidden="true"/> AxéCloud. Feito para a sua casa. <a href="/privacidade">Privacidade</a><a href="/termos">Termos</a></footer>
 </div></div>;
}
function Sweep({active,direction,reduced}:{active:boolean;direction:number;reduced:boolean}){
 const [entry]=useState({active,direction,reduced});
 const start=`translateX(${-entry.direction*112}%)`,end=`translateX(${entry.direction*112}%)`,play=entry.active&&!entry.reduced;
 return <motion.div className={`auth-sweep ${entry.direction<0?'auth-sweep--back':''}`} aria-hidden="true"
  initial={{transform:play?start:end}} animate={{transform:play?[start,'translateX(0%)',end]:end}}
  transition={{duration:play?1.2:0,ease:[.65,0,.35,1],times:[0,.46,1]}}/>;
}
export function PasswordField({id,label='Sua senha',value,onChange,autoComplete='current-password',disabled=false}:{id:string;label?:string;value:string;onChange:(value:string)=>void;autoComplete?:string;disabled?:boolean}){
 const [visible,setVisible]=useState(false);
 return <div className="field"><label htmlFor={id}>{label}</label><div className="password-field input-wrap"><LockKeyhole className="input-icon" size={18} aria-hidden="true"/>
  <input id={id} name={id} type={visible?'text':'password'} value={value} onChange={e=>onChange(e.target.value)} autoComplete={autoComplete} disabled={disabled} required maxLength={128} placeholder="Digite sua senha"/>
  <button className="eye-button" type="button" onClick={()=>setVisible(!visible)} aria-label={visible?'Ocultar senha':'Mostrar senha'} aria-pressed={visible}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button>
 </div></div>;
}
type Props={role:AccessRole|null;onChoose:(role:AccessRole|null)=>void;email:string;setEmail:(value:string)=>void;memberId:string;setMemberId:(value:string)=>void;
 password:string;setPassword:(value:string)=>void;memberPassword:string;setMemberPassword:(value:string)=>void;remember:boolean;setRemember:(value:boolean)=>void;
 busy:boolean;error:string|null;info:string|null;updated:boolean;onSubmit:(event:React.FormEvent)=>void;onEmailBlur:()=>void;restored?:React.ReactNode};
export function LoginPanels(p:Props){
 const reducedPreference=useReducedMotion(),[keyboard,setKeyboard]=useState(false),[help,setHelp]=useState(false);
 const reduced=Boolean(reducedPreference)||keyboard,previous=useRef(p.role),mounted=useRef(false),heading=useRef<HTMLHeadingElement>(null);
 const direction=p.role?1:-1;
 const changed=previous.current!==p.role;
 useEffect(()=>{if(mounted.current)heading.current?.focus({preventScroll:true});mounted.current=true;previous.current=p.role;setHelp(false);},[p.role]);
 return <div className={`login-shell access-shell ${p.role?'form-shell':'choice-shell'}`} onKeyDownCapture={()=>setKeyboard(true)} onPointerDownCapture={()=>setKeyboard(false)}>
  <Sweep key={p.role||'selection'} active={mounted.current||changed} direction={direction} reduced={reduced}/>
  <div className="access-stack">{([null,'membro','zelador'] as const).map(role=>{
   const active=p.role===role,member=role==='membro',Icon=member?UsersRound:House,id=(name:string)=>`${role||'selection'}-${name}`;
   return <motion.div key={role||'selection'} className={`access-panel ${role?'form-panel':'choice-panel'}`} aria-hidden={!active} inert={!active}
    initial={false} animate={{opacity:active?1:0,transform:reduced?'none':`translateX(${active?0:-direction*32}px)`}}
    transition={{duration:reduced?0:active?.26:.12,ease:[.23,1,.32,1],delay:reduced?0:1.2*(active?.43:.36)}}>
    {!role?<section aria-labelledby={id('title')}><div className="welcome-mark"><UsersRound size={25} strokeWidth={1.6}/></div>
     <h1 id={id('title')} ref={active?heading:undefined} tabIndex={-1}>Bem-vindo ao AxéCloud</h1><p className="intro">Como você deseja acessar?</p>
     <div className="choices"><button className="choice member-choice" onClick={()=>p.onChoose('membro')}><span className="choice-icon"><UsersRound/></span><span className="choice-copy"><strong>Sou membro</strong><span>Ver meus avisos, giras e mensalidades.</span></span><ChevronRight className="choice-chevron"/></button>
      <button className="choice admin-choice" onClick={()=>p.onChoose('zelador')}><span className="choice-icon"><House/></span><span className="choice-copy"><strong>Administrar meu terreiro</strong><span>Sou zelador(a) ou responsável pela gestão.</span></span><ChevronRight className="choice-chevron"/></button></div>
     <div className="first-access"><strong>Ainda não tem acesso?</strong><p>Peça o link de cadastro ao responsável da sua casa.</p></div>
     <button className="help-toggle" aria-expanded={help} aria-controls="choice-help" onClick={()=>setHelp(!help)}><CircleHelp size={17}/> Não sei qual opção escolher</button>
     {help&&<div className="help-box" id="choice-help"><p>É filho(a) de santo? Escolha <strong>Sou membro</strong>.</p><p>Cuida da gestão da casa? Escolha <strong>Administrar meu terreiro</strong>.</p></div>}
    </section>:<section aria-labelledby={id('title')}>
     <button className="back-button" disabled={p.busy} onClick={()=>p.onChoose(null)}><ArrowLeft size={17}/>Alterar tipo de acesso</button>
     <div className="role-context"><span className="role-symbol"><Icon size={25} strokeWidth={1.6}/></span></div>
     <h1 id={id('title')} ref={active?heading:undefined} tabIndex={-1}>{member?'Acesso do membro':'Gestão do terreiro'}</h1>
     <p className="intro">{member?'Entre com seus dados de filho(a) de santo.':'Entre com os dados de quem administra a casa.'}</p>
     {!member&&p.restored?p.restored:<form onSubmit={p.onSubmit}>
      <div className="field"><label htmlFor={id('identifier')}>{member?'WhatsApp, e-mail ou registro':'E-mail da gestão'}</label><div className="input-wrap">{member?<ContactRound className="input-icon" size={18}/>:<Mail className="input-icon" size={18}/>}
       <input id={id('identifier')} name={id('identifier')} type={member?'text':'email'} inputMode={member?'text':'email'} autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={254} disabled={p.busy}
        placeholder={member?'Seu WhatsApp com DDD, e-mail ou AXC':'Seu e-mail de cadastro'} value={member?p.memberId:p.email} onChange={e=>member?p.setMemberId(e.target.value):p.setEmail(e.target.value)} onBlur={member?undefined:p.onEmailBlur}/></div>
       <span className="field-hint" aria-hidden={!member}>{member?'Use o contato que você informou à sua casa.':'\u00a0'}</span></div>
      <PasswordField key={role+String(active)} id={id('password')} value={member?p.memberPassword:p.password} onChange={member?p.setMemberPassword:p.setPassword} disabled={p.busy}/>
      <div className="form-options"><label className="remember"><input type="checkbox" checked={p.remember} onChange={e=>p.setRemember(e.target.checked)} disabled={p.busy}/>Lembrar meu acesso</label>
       <a className="forgot" href={`/recuperar-senha?modo=${member?'filho':'zelador'}${!member&&p.email?'&email='+encodeURIComponent(p.email):''}`}>Esqueci minha senha</a></div>
      <p className="field-hint remember-hint">Lembra sua identificação neste aparelho. Sua senha não é salva pelo AxéCloud.</p>
      {active&&p.error&&<p className="error" role="alert">{p.error}</p>}
      {active&&(p.info||p.updated)&&<p className="help-box" role="status">{p.info||(p.updated?'Senha atualizada. Entre com sua nova senha.':'')}</p>}
      <button className="submit" type="submit" disabled={p.busy}>{p.busy?<><LoaderCircle className="spinner" size={18}/>Entrando…</>:<>{member?'Entrar como membro':'Entrar na gestão'}<ArrowRight size={18}/></>}</button>
      <div className="switch-access"><span>{member?'Quer administrar a casa?':'É filho(a) de santo da casa?'}</span><button className="text-button" type="button" disabled={p.busy} onClick={()=>p.onChoose(member?'zelador':'membro')}>{member?'Acessar a gestão do terreiro':'Acessar meu perfil de membro'}</button></div>
     </form>}
    </section>}
   </motion.div>;
  })}</div>
 </div>;
}
