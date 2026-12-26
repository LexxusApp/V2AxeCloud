import {useEffect,useState} from 'react';
import type {Session} from '@supabase/supabase-js';
import {authFetch} from '../lib/authenticatedFetch';
import {withCompatibleAbortTimeout} from '../lib/browserCapabilities';

type State='checking'|'active'|'member'|'subscription_expired'|'blocked'|'deleted'|'revoked'|'error';
const valid=new Set<State>(['active','member','subscription_expired','blocked','deleted','revoked']);

/** Cache and role hints never grant permission to mount a private module. */
export function useTenantModuleAccess(session:Session|null,navigation:string,enabled=true){
  const userId=session?.user.id||'',key=userId+':'+navigation;
  const [result,setResult]=useState<{key:string;state:State}>({key:'',state:'checking'});
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    if(!enabled||!userId||!session)return;
    let stopped=false,sequence=0;
    const controller=new AbortController();
    const check=async()=>{
      const request=++sequence;
      try{
        const response=await withCompatibleAbortTimeout(controller.signal,12000,signal=>authFetch('/api/v1/account/module-access',{cache:'no-store',signal},session.access_token));
        const data=await response.json();
        if(stopped||request!==sequence)return;
        if(!response.ok||data.userId!==userId||!valid.has(data.state))throw Error('Access unavailable');
        setResult({key,state:data.state});
      }catch{if(!stopped&&request===sequence)setResult({key,state:'error'});}
    };
    const visible=()=>{if(document.visibilityState==='visible')void check();};
    const denied=(event:Event)=>{
      const detail=(event as CustomEvent).detail;
      if(detail?.userId!==userId||!valid.has(detail.state))return;
      sequence++;setResult({key,state:detail.state});
    };
    void check();const timer=window.setInterval(visible,30000);
    window.addEventListener('focus',visible);document.addEventListener('visibilitychange',visible);
    window.addEventListener('axecloud:module-access-denied',denied);
    return()=>{stopped=true;controller.abort();clearInterval(timer);window.removeEventListener('focus',visible);document.removeEventListener('visibilitychange',visible);window.removeEventListener('axecloud:module-access-denied',denied);};
  },[userId,key,retry,enabled,session?.access_token]);
  return {state:result.key===key?result.state:'checking' as State,retry:()=>{setResult({key,state:'checking'});setRetry(value=>value+1);}};
}
