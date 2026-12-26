export const BIRTHDAY_TIME_ZONE = 'America/Sao_Paulo';
export type BirthdayPerson = { id:string; name:string; photoUrl:string|null; birthDay:number; birthMonth:number; isToday:boolean; canGreet:boolean };
export function birthdayClock(now = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', {timeZone:BIRTHDAY_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const get=(type:string)=>p.find(x=>x.type===type)!.value;
  return {day:`${get('year')}-${get('month')}-${get('day')}`,month:`${get('year')}-${get('month')}`,hour:Number(get('hour'))};
}
export function parseBirthday(value:unknown): {year:number;month:number;day:number}|null {
  const m=/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(String(value||''));
  if(!m)return null;
  const year=+m[1],month=+m[2],day=+m[3];
  if(year<1000||year>9999||month<1||month>12||day<1||day>new Date(Date.UTC(year,month,0)).getUTCDate())return null;
  return {year,month,day};
}
export function observedBirthday(value:unknown,year:number):string|null {
  const date=parseBirthday(value);if(!date)return null;
  const day=Math.min(date.day,new Date(Date.UTC(year,date.month,0)).getUTCDate());
  return `${year}-${String(date.month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
}
export function isActiveBirthdayMember(row:{status?:unknown}) { return ['ativo','active'].includes(String(row.status||'').trim().toLowerCase()); }
export function birthdayPeople(rows:Record<string,any>[],month:string,selfUserId:string,now=new Date()):BirthdayPerson[] {
  const today=birthdayClock(now).day,selected=Number(month.slice(5,7));
  return rows.filter(row=>isActiveBirthdayMember(row)&&row.display_birthday!==false&&String(row.data_nascimento).slice(0,10)<=today&&parseBirthday(row.data_nascimento)?.month===selected)
    .map(row=>{const date=parseBirthday(row.data_nascimento)!;return {id:String(row.id),name:String(row.nome||'Membro da casa'),photoUrl:safeBirthdayPhoto(row.foto_url),birthDay:date.day,birthMonth:date.month,isToday:month===today.slice(0,7)&&observedBirthday(row.data_nascimento,Number(today.slice(0,4)))===today,canGreet:Boolean(row.user_id&&row.user_id!==selfUserId)};})
    .sort((a,b)=>Number(b.isToday)-Number(a.isToday)||a.birthDay-b.birthDay||a.name.localeCompare(b.name,'pt-BR')||a.id.localeCompare(b.id));
}
export function safeBirthdayPhoto(value:unknown):string|null {
  try {const url=new URL(String(value||''));return ['https:','http:'].includes(url.protocol)?url.href:null;}catch{return null;}
}
