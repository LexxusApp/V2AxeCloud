import {useCallback} from 'react';
import BirthdayCard from '../shared/BirthdayCard';
import {previewSession,request,scoped} from './remote/session';
import {refreshResource,readValue} from './remote/runtime';
import {setBirthdayChatIntent} from '../../src/lib/birthdayChatIntent';
import type {BirthdayPerson} from '../../lib/birthdayCalendar';
export default function BirthdayManagerCard({navigate}:{navigate:(tab:string)=>void}){
  const session=(()=>{try{return previewSession();}catch{return null;}})();
  const tenantId=session?.tenantId||'',userId=session?.userId||'';
  const load=useCallback((month:string,_signal:AbortSignal)=>request(scoped('/api/v1/birthdays?month='+encodeURIComponent(month))),[tenantId,userId]);
  const greet=useCallback(async(person:BirthdayPerson)=>{
    const result=await request('/api/v1/chat/conversations','POST',{tenantId,targetFilhoId:person.id});
    if(!result.conversationId)throw Error('Não foi possível abrir a conversa.');
    await refreshResource('inbox');setBirthdayChatIntent(tenantId,userId,result.conversationId,person.name);navigate('chat');
  },[tenantId,userId,navigate]);
  const selfId=(readValue<any[]>('memberRows')||[]).find(row=>row.user_id===userId)?.id;
  return <BirthdayCard compact scope={`${tenantId}:${userId}`} selfId={selfId} load={load} onGreet={greet}/>;
}
