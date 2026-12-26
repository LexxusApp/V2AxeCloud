import type {Express} from 'express';
import type {SupabaseClient} from '@supabase/supabase-js';
import {requireApiTenantRead} from './routeAuthHelpers.js';
import {nightModeState} from '../../lib/nightMode.js';
export function registerNightModeRoutes(app:Express,sb:SupabaseClient){
 app.get('/api/v1/night-mode/status',async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  const scope=await requireApiTenantRead(sb,req,res,req.query.tenantId);if(!scope)return;
  try{
   const query=sb.from('night_outbound_queue').select('id,source,status,available_at,operation_id,created_at',{count:'exact'}).eq('tenant_id',scope.tenantId).in('status',['pending','processing']).order('created_at',{ascending:false}).limit(200);
   const result=await query;if(result.error)throw result.error;
   const rows=result.data||[],operation=String(req.query.operationId||'');
   const operationCount=operation?rows.filter(r=>r.operation_id===operation).length:0;
   return res.json({...nightModeState(),pendingCount:result.count??rows.length,operationCount,items:rows.slice(0,40).map(({id,source,status,available_at})=>({id,source,status,availableAt:available_at}))});
  }catch{return res.status(503).json({error:'Não foi possível consultar os envios na fila. Tente novamente.'});}
 });
}
