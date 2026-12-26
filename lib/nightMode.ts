export const NIGHT_TIME_ZONE='America/Sao_Paulo';
const accessSources=new Set(['dados_acesso','acesso_membro','acesso_filho','credentials','care_consulente_otp','member_registration_otp','registration_otp','register_otp','member_registration_phone','member_password_recovery','forgot_password','forgot_password_otp','recuperar_senha','password_recovery','password_reset','manager_password_recovery']);
export function essentialNightMessage(source?:string,template?:string){
  return accessSources.has(String(source||'').trim().toLowerCase()) || /^(?:acesso_membro_|conta_membro_(?:cadastro|portal)_|recuperar_senha_|recuperacao_senha_|codigo_verificacao_)/.test(String(template||'').toLowerCase());
}
export function nightModeState(at=new Date()){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:NIGHT_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(at);
  const get=(key:string)=>Number(parts.find(p=>p.type===key)!.value);
  const hour=get('hour'),active=hour>=22||hour<8;
  const target=new Date(Date.UTC(get('year'),get('month')-1,get('day')+(hour>=22?1:0),8));
  // Resolve 08:00 with date parts, also supported by older mobile Safari.
  const nominal=target.getTime();
  for(let pass=0;pass<2;pass++){
    const local=new Intl.DateTimeFormat('en-US',{timeZone:NIGHT_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(target);
    const value=(key:string)=>Number(local.find(p=>p.type===key)!.value);
    const represented=Date.UTC(value('year'),value('month')-1,value('day'),value('hour')%24,value('minute'),value('second'));
    target.setTime(nominal-(represented-target.getTime()));
  }
  return {active,timeZone:NIGHT_TIME_ZONE,startHour:22,endHour:8,nextDispatchAt:active?target.toISOString():null};
}
