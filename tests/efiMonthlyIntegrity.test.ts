import test from 'node:test';
import assert from 'node:assert/strict';
import {canAccessEfiMonthlyCharge} from '../api/lib/efiMensalidadeAccess.ts';
import {processarBaixaAutomaticaMensalidade,createDynamicMensalidadePix,EFI_PILOT_TENANT_ID as house} from '../api/lib/efiMensalidadePilot.ts';
const own='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const child='20000000-0000-4000-8000-000000000001',otherChild='20000000-0000-4000-8000-000000000002',debt='30000000-0000-4000-8000-000000000001';
test('pausa impede novas cobranças antes de acessar o banco ou gravar eventos',async()=>{
  const result=await createDynamicMensalidadePix({supabaseAdmin:{from(){throw Error('Nenhuma consulta deve ocorrer');}} as any,tenantId:house,mensalidadeId:debt});
  assert.equal(result.success,false);assert.match(result.error!,/pausadas/);
});
function fixture(){
 const tables:any={financeiro:[{id:debt,tenant_id:house,filho_id:child,categoria:'Mensalidade',tipo:'entrada'}],perfil_lider:[{id:house}],filhos_de_santo:[{id:child,user_id:own,tenant_id:house,lider_id:house,status:'Ativo'},{id:otherChild,user_id:other,tenant_id:house,lider_id:house,status:'Ativo'}],piloto_coadministradores:[]};
 const sb:any={from(table:string){let rows=[...(tables[table]||[])];const q:any={select:()=>q,eq:(k:string,v:any)=>{rows=rows.filter((r:any)=>r[k]===v);return q;},or:(s:string)=>{rows=rows.filter((r:any)=>s.split(',').some(p=>{const[k,,v]=p.split('.');return r[k]===v;}));return q;},maybeSingle:async()=>({data:rows[0]||null,error:null})};return q;}};
 return {sb,tables};
}
test('cobrança Efí exige casa, mensalidade e vínculo ativo do membro real',async()=>{
 const f=fixture();assert.equal(await canAccessEfiMonthlyCharge(f.sb,{id:own},house,debt),true);
 assert.equal(await canAccessEfiMonthlyCharge(f.sb,{id:other},house,debt),false);
 assert.equal(await canAccessEfiMonthlyCharge(f.sb,{id:house},other,debt),false);
 f.tables.filhos_de_santo[0].status='Inativo';assert.equal(await canAccessEfiMonthlyCharge(f.sb,{id:own},house,debt),false);
 f.tables.financeiro[0].categoria='Cantina';assert.equal(await canAccessEfiMonthlyCharge(f.sb,{id:house},house,debt),false);
});
test('permissão de leitura não permite gerar cobrança para outro membro',async()=>{
 const f=fixture(),grant={tenant_id:house,user_id:other,filho_id:otherChild,ativo:true,permissoes:{finance:'visualizar'}};
 f.tables.piloto_coadministradores.push(grant);assert.equal(await canAccessEfiMonthlyCharge(f.sb,{id:other},house,debt,true),false);
 grant.permissoes.finance='gerenciar';assert.equal(await canAccessEfiMonthlyCharge(f.sb,{id:other},house,debt,true),true);
 assert.equal(await canAccessEfiMonthlyCharge(f.sb,{id:other},house,debt,false),false);
 grant.ativo=false;assert.equal(await canAccessEfiMonthlyCharge(f.sb,{id:other},house,debt,true),false);
});
test('webhook não quita dívida sem confirmação obtida do banco, e usa apenas dados bancários verificados',async()=>{
 const calls:any[]=[];let notifications=0;
 const sb:any={rpc:async(name:string,args:any)=>{calls.push({name,args});return {data:{id:debt,filhoId:child,valor:10,replayed:false},error:null};}};
 const args={supabaseAdmin:sb,txid:'QATEST',memberEvent:{tenant_id:house},pixItem:{valor:'999',endToEndId:'FORGED'},notifyFn:async()=>{notifications++;}};
 assert.equal((await processarBaixaAutomaticaMensalidade({...args,verifyBank:async()=>({paid:false,status:'ATIVA',raw:{}})})).success,false);assert.equal(calls.length,0);
 const bank:any={paid:true,status:'CONCLUIDA',raw:{txid:'QATEST',valor:{original:'10.00'},pix:[{valor:'10.00',endToEndId:'BANKTRANSFER',horario:'2026-11-22T12:00:00Z'}]}};
 assert.equal((await processarBaixaAutomaticaMensalidade({...args,verifyBank:async()=>bank})).success,true);
 assert.equal(calls[0].name,'confirmar_mensalidade_efi');assert.equal(calls[0].args.p_valor,10);assert.equal(calls[0].args.p_e2e,'BANKTRANSFER');assert.equal(notifications,1);
 bank.raw.pix[0].valor='9.00';assert.equal((await processarBaixaAutomaticaMensalidade({...args,verifyBank:async()=>bank})).success,false);assert.equal(calls.length,1);
 bank.raw.pix[0].valor='10.00';sb.rpc=async()=>({data:null,error:{code:'23505'}});assert.equal((await processarBaixaAutomaticaMensalidade({...args,verifyBank:async()=>bank})).success,false);assert.equal(notifications,1);
 sb.rpc=async()=>({data:{id:debt,replayed:true,filhoId:child},error:null});assert.equal((await processarBaixaAutomaticaMensalidade({...args,verifyBank:async()=>bank})).success,true);assert.equal(notifications,1);
});
