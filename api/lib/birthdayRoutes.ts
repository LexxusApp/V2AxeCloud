import type {Express,Request,Response} from 'express';
import type {SupabaseClient} from '@supabase/supabase-js';
import {requireApiTenantRead} from './routeAuthHelpers.js';
import {isValidUuid,assertZeladorOrGlobalAdmin} from './tenantAccess.js';
import {birthdayClock,birthdayPeople,isActiveBirthdayMember,observedBirthday} from '../../lib/birthdayCalendar.js';

export async function birthdayHouse(db:SupabaseClient,tenantId:string) {
  if(!isValidUuid(tenantId))throw Error('Casa inválida.');
  const {data,error}=await db.from('perfil_lider').select('id,tenant_id,nome_terreiro').or(`id.eq.${tenantId},tenant_id.eq.${tenantId}`).maybeSingle();
  if(error)throw error;if(!data)throw Error('Casa não encontrada.');
  return {leaderId:String(data.id),tenantId:String(data.tenant_id||data.id),name:String(data.nome_terreiro||'Sua casa'),refs:[...new Set([data.id,data.tenant_id].filter(Boolean))] as string[]};
}
export async function loadBirthdayRows(db:SupabaseClient,refs:string[]) {
  const rows:Record<string,any>[]=[];
  for(let offset=0;;offset+=500){
    const {data,error}=await db.from('filhos_de_santo').select('id,nome,foto_url,data_nascimento,status,user_id,tenant_id,lider_id,display_birthday,receive_birthday_greetings')
      .or(`tenant_id.in.(${refs.join(',')}),and(tenant_id.is.null,lider_id.in.(${refs.join(',')}))`).order('id').range(offset,offset+499);
    if(error)throw error;rows.push(...(data||[]));if(!data||data.length<500)return rows;
  }
}
export function registerBirthdayRoutes(app:Express,db:SupabaseClient) {
  async function authorize(req:Request,res:Response,manager=false){
    if(!isValidUuid(String(req.query.tenantId||req.body?.tenantId||''))){res.status(400).json({error:'Informe uma casa válida.'});return null;}
    const access=await requireApiTenantRead(db,req,res,req.query.tenantId||req.body?.tenantId);if(!access)return null;
    const house=await birthdayHouse(db,access.tenantId);
    const {data:own,error}=await db.from('filhos_de_santo').select('id,status').eq('user_id',access.user.id)
      .or(`tenant_id.in.(${house.refs.join(',')}),and(tenant_id.is.null,lider_id.in.(${house.refs.join(',')}))`).maybeSingle();
    if(error)throw error;
    if(own&&!isActiveBirthdayMember(own)){res.status(403).json({error:'Seu vínculo com a casa está inativo.'});return null;}
    if(!own||manager){if(!await assertZeladorOrGlobalAdmin(db,access.user,house.tenantId)){res.status(403).json({error:'Acesso restrito à zeladoria.'});return null;}}
    res.setHeader('Cache-Control','private, no-store');return {...access,house};
  }
  app.get('/api/v1/birthdays',async(req,res)=>{
    try{
      const access=await authorize(req,res);if(!access)return;
      const month=String(req.query.month||birthdayClock().month);
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||+month.slice(0,4)<1900)return res.status(400).json({error:'Mês inválido.'});
      return res.json({data:birthdayPeople(await loadBirthdayRows(db,access.house.refs),month,access.user.id),month,timeZone:'America/Sao_Paulo'});
    }catch{return res.status(503).json({error:'Não foi possível consultar os aniversariantes. Tente novamente.'});}
  });
  app.get('/api/v1/birthdays/inbox',async(req,res)=>{
    try{
      const access=await authorize(req,res);if(!access)return;
      const {data,error}=await db.from('birthday_deliveries').select('id,occurrence_date,event_kind,payload,created_at,read_at,subject_id')
        .in('tenant_id',access.house.refs).eq('recipient_user_id',access.user.id).eq('channel','in_app').eq('status','sent').order('created_at',{ascending:false}).limit(60);
      if(error)throw error;
      const rows=await loadBirthdayRows(db,access.house.refs);
      const items=(data||[]).flatMap(row=>{
        if(row.event_kind==='birthday_summary'){
          const names=rows.filter(child=>isActiveBirthdayMember(child)&&child.display_birthday!==false&&observedBirthday(child.data_nascimento,+row.occurrence_date.slice(0,4))===row.occurrence_date).map(child=>child.nome);
          return names.length?[{id:row.id,title:'Aniversariantes da casa',body:`${names.join(', ')}. Celebre com a corrente!`,created_at:row.created_at,kind:row.event_kind,target:'dashboard',read:Boolean(row.read_at)}]:[];
        }
        const self=rows.find(child=>child.id===row.subject_id&&child.user_id===access.user.id&&isActiveBirthdayMember(child));
        return self?[{id:row.id,title:'Feliz aniversário!',body:`${access.house.name} deseja a você um novo ciclo de alegria, saúde e muito axé!`,created_at:row.created_at,kind:row.event_kind,target:'home',read:Boolean(row.read_at)}]:[];
      });
      return res.json({data:items});
    }catch{return res.status(503).json({error:'Não foi possível consultar os avisos de aniversário.'});}
  });
  app.patch('/api/v1/birthdays/inbox/:id/read',async(req,res)=>{
    try{
      const access=await authorize(req,res);if(!access)return;
      if(!isValidUuid(String(req.params.id)))return res.status(400).json({error:'Aviso inválido.'});
      const {data,error}=await db.from('birthday_deliveries').update({read_at:new Date().toISOString()}).eq('id',req.params.id).in('tenant_id',access.house.refs).eq('recipient_user_id',access.user.id).eq('channel','in_app').select('id').maybeSingle();
      if(error)throw error;if(!data)return res.status(404).json({error:'Aviso não encontrado.'});return res.json({success:true});
    }catch{return res.status(503).json({error:'Não foi possível confirmar a leitura.'});}
  });
  app.get('/api/v1/birthdays/deliveries',async(req,res)=>{
    try{
      const access=await authorize(req,res,true);if(!access)return;
      const {data,error}=await db.from('birthday_deliveries').select('id,occurrence_date,event_kind,channel,status,attempts,provider_id,error,updated_at,subject_id').in('tenant_id',access.house.refs).order('updated_at',{ascending:false}).limit(100);
      if(error)throw error;
      const children=await loadBirthdayRows(db,access.house.refs);
      return res.json({data:(data||[]).map(row=>({...row,recipientName:row.event_kind==='birthday_summary'?'Zeladoria':children.find(child=>child.id===row.subject_id)?.nome||'Membro indisponível'}))});
    }catch{return res.status(503).json({error:'Não foi possível consultar os envios de aniversário.'});}
  });
  app.post('/api/v1/birthdays/deliveries/:id/retry',async(req,res)=>{
    try{
      const access=await authorize(req,res,true);if(!access)return;
      const clock=birthdayClock();if(clock.hour<9||clock.hour>=20)return res.status(409).json({error:'A recuperação funciona das 9h às 20h do próprio dia.'});
      if(!isValidUuid(String(req.params.id)))return res.status(400).json({error:'Envio inválido.'});
      const {data,error}=await db.from('birthday_deliveries').update({next_attempt_at:new Date().toISOString()}).eq('id',req.params.id).in('tenant_id',access.house.refs).eq('occurrence_date',clock.day).in('status',['pending','failed']).lt('attempts',48).select('id').maybeSingle();
      if(error)throw error;if(!data)return res.status(409).json({error:'Este envio já foi concluído, expirou ou precisa de confirmação do provedor.'});
      return res.json({success:true,message:'Nova tentativa agendada para o próximo processamento.'});
    }catch{return res.status(503).json({error:'Não foi possível agendar a nova tentativa.'});}
  });
}
