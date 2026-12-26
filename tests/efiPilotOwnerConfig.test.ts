import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {registerEfiMensalidadeRoutes} from '../api/lib/efiMensalidadeRoutes';
import {EFI_PILOT_TENANT_ID} from '../api/lib/efiMensalidadePilot';

async function fixture(userId: string) {
 let reads = 0;
 const sb: any = {
  auth: {getUser: async () => ({data:{user:{id:userId}},error:null})},
  from() {
   reads++;
   const query: any = {
    select:()=>query,eq:()=>query,order:()=>query,limit:()=>query,
    maybeSingle:async()=>({data:null,error:null}),
   };
   return query;
  },
 };
 const handlers = new Map<string, any>();
 const app: any = {
  get:(path:string,handler:any)=>handlers.set('GET '+path,handler),
  post:(path:string,handler:any)=>handlers.set('POST '+path,handler),
 };
 registerEfiMensalidadeRoutes(app,{supabaseAdmin:sb});
 return {
  reads:()=>reads,
  async request(method: 'GET'|'POST') {
   let status=200;
   let payload:any;
   const res:any={status(code:number){status=code;return res},json(data:any){payload=data}};
   await handlers.get(method+' /api/v1/financial/mensalidade/auto-config')({
    headers:{authorization:'Bearer '+randomUUID()},query:{tenantId:EFI_PILOT_TENANT_ID},
    body:{tenant_id:EFI_PILOT_TENANT_ID},
   },res);
   return {status,payload};
  },
 };
}

test('only the pilot owner can read or change the receipt configuration', async () => {
 const outsider=await fixture(randomUUID());
 assert.equal((await outsider.request('GET')).status,403);
 assert.equal((await outsider.request('POST')).status,403);
 assert.equal(outsider.reads(),0);
 const owner=await fixture(EFI_PILOT_TENANT_ID);
 assert.deepEqual(await owner.request('GET'),{status:200,payload:{
  isPilot:true,active:false,nome_completo:'',documento:'',data_nascimento:'',
  celular:'',chave_pix:'',tipo_chave:'cpf',
 }});
 assert.equal((await owner.request('POST')).status,409);
});
