import {mkdirSync, readFileSync, writeFileSync, linkSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {CARE_PILOT_TENANT} from '../../lib/care.js';

const limits = {name:100, tradition:80, area:120, about:500, visit:400, accessibility:200, event:150, contact:80};
function folder(tenant:string){
  if (tenant!==CARE_PILOT_TENANT) throw new Error('Fora do piloto');
  return join(homedir(),'.axecloud','presence',tenant);
}
export function readPresence(tenant:string){
  const dir=folder(tenant);
  let draft={revision:0,profile:{}};
  for (;;) {
    try { draft=JSON.parse(readFileSync(join(dir,(draft.revision+1)+'.json'),'utf8')); }
    catch (e:any) { if(e.code==='ENOENT') return draft; throw e; }
  }
}
export function savePresence(tenant:string, body:any){
  const dir=folder(tenant);
  const conflict={status:409,body:{error:'O perfil mudou em outra aba. Recarregue antes de editar.'}};
  if(body?.revision!==readPresence(tenant).revision)return conflict;
  const profile:Record<string,string>={};
  for(const [field,max] of Object.entries(limits)){
    const value=body.profile?.[field]??'';
    if(typeof value!=='string'||value.length>max)return {status:400,body:{error:'Confira os campos do perfil.'}};
    profile[field]=value.trim();
  }
  if(!profile.name)return {status:400,body:{error:'Informe o nome da casa.'}};
  mkdirSync(dir,{recursive:true,mode:0o700});
  const draft={revision:body.revision+1,profile,updatedAt:new Date().toISOString()};
  const temp=join(dir,randomUUID());
  writeFileSync(temp,JSON.stringify(draft),{mode:0o600,flag:'wx'});
  try {linkSync(temp,join(dir,draft.revision+'.json'));}
  catch(e:any){if(e.code==='EEXIST')return conflict;throw e;}
  finally{unlinkSync(temp);}
  return {status:200,body:draft};
}
