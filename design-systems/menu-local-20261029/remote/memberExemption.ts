import {previewSession,request,scoped} from './session';
import {readValue,refreshResource} from './runtime';

export async function exemptMonthlyMember(memberId:string){
  const {profile}=previewSession();
  if(profile?.is_co_admin===true&&profile.permissoes?.members!=='gerenciar')throw Error('A isenção precisa ser definida pelo titular ou por quem gerencia os membros.');
  const member=(readValue<any[]>('members')||[]).find(row=>row.id===memberId);
  if(!member)throw Error('Atualize a lista antes de isentar este membro.');
  if(member.monthlyExempt===true)return;
  const result=await request(scoped(`/api/children/${encodeURIComponent(memberId)}`),'PUT',{mensalidade_isento:true});
  if(result.success!==true)throw Error('O servidor não confirmou a isenção. Atualize a lista antes de repetir.');
  await refreshResource('members');
  if((readValue<any[]>('members')||[]).find(row=>row.id===memberId)?.monthlyExempt!==true)throw Error('Não foi possível confirmar a isenção. Atualize a lista antes de repetir.');
  await refreshResource('finance');
}
