import type {Express} from 'express';
import {createHash} from 'node:crypto';
import {createRateLimit} from './rateLimit.js';
import {sendPublicContactEmail,publicContactMailConfigured,type PublicContact} from './publicContactMail.js';
export function registerPublicContactRoutes(app:Express,deps:{send?:(input:PublicContact)=>Promise<void>;configured?:()=>boolean}={}){
 const sends=new Map<string,{hash:string;result:Promise<void>;expires:number}>();
 const limit=createRateLimit({windowMs:15*60*1000,max:5,keyPrefix:'public-contact',message:{error:'Você enviou muitas mensagens. Aguarde alguns minutos antes de tentar novamente.'}});
 app.post('/api/public/contact',limit,async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(!['https://axecloud.com.br','https://www.axecloud.com.br'].includes(String(req.headers.origin||'')))return res.status(403).json({error:'Abra o formulário pelo site do AxéCloud.'});
  const raw=req.body||{},name=typeof raw.name==='string'?raw.name.trim():'',email=typeof raw.email==='string'?raw.email.trim():'',message=typeof raw.message==='string'?raw.message.trim():'',id=typeof raw.id==='string'?raw.id:'';
  if(raw.website)return res.json({ok:true});
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)||name.length<2||name.length>120||/[\r\n\x00-\x1f]/.test(name)||email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||/[\r\n<>]/.test(email)||message.length<10||message.length>4000||message.includes('\0'))return res.status(422).json({error:'Confira seu nome, um e-mail válido e uma mensagem de 10 a 4.000 caracteres.'});
  if(!(deps.configured||publicContactMailConfigured)())return res.status(503).json({error:'O envio está temporariamente indisponível. Tente novamente em alguns minutos.'});
  const now=Date.now();for(const[key,value]of sends)if(value.expires<=now)sends.delete(key);
  if(sends.size>=1000&&!sends.has(id))return res.status(503).json({error:'O envio está ocupado. Tente novamente em alguns minutos.'});
  const hash=createHash('sha256').update(JSON.stringify([name,email,message])).digest('hex');let entry=sends.get(id);
  if(entry&&entry.hash!==hash)return res.status(409).json({error:'A mensagem foi alterada. Reabra o formulário e tente novamente.'});
  if(!entry){entry={hash,expires:now+15*60*1000,result:Promise.resolve().then(()=>(deps.send||sendPublicContactEmail)({name,email,message}))};sends.set(id,entry);}
  try{await entry.result;return res.json({ok:true});}catch{console.error('[public-contact] SMTP não confirmou o envio');return res.status(502).json({error:'Não foi possível confirmar o envio. Tente novamente mais tarde.'});}
 });
}
