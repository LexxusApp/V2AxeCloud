import {useCallback} from 'react';
import BirthdayCard from '../shared/BirthdayCard';
import {memberSession} from './session';
import {readJson} from './data';
import {setBirthdayChatIntent} from '../../src/lib/birthdayChatIntent';
import type {BirthdayPerson} from '../../lib/birthdayCalendar';
export default function Birthdays({navigate}:{navigate:(tab:string)=>void}){
  const {tenant,user,member}=memberSession(),tenantId=tenant.tenant_id;
  const load=useCallback((month:string,signal:AbortSignal)=>readJson('/api/v1/birthdays?tenantId='+encodeURIComponent(tenantId)+'&month='+encodeURIComponent(month),{signal}),[tenantId,user.id]);
  const greet=useCallback(async(person:BirthdayPerson)=>{
    const result=await readJson('/api/v1/chat/conversations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenantId,targetFilhoId:person.id})});
    if(!result.conversationId)throw Error('Não foi possível abrir a conversa.');
    setBirthdayChatIntent(tenantId,user.id,result.conversationId,person.name);navigate('chat');
  },[tenantId,user.id,navigate]);
  return <BirthdayCard scope={`${tenantId}:${user.id}`} selfId={member.id} load={load} onGreet={greet}/>;
}
