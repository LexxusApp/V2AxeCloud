import test from 'node:test';
import assert from 'node:assert/strict';
import {registerDiretorioPublicRoutes} from '../api/lib/diretorioPublicRoutes';
test('claim validates the request before lookup and preserves the public photo owner guard',async()=>{
 let claim:any,photo:any;
 const app:any={get(path:string,...h:any[]){if(path==='/api/v1/public/diretorio/foto/:slug')photo=h.at(-1);},post(path:string,...h:any[]){if(path.endsWith('/:slug/reivindicar'))claim=h.at(-1);}};
 const query:any={select:()=>query,in:()=>query,limit:()=>query,maybeSingle:async()=>({data:{claimed_by_tenant_id:null,foto_url:'https://example.test/photo.jpg'},error:null})};
 registerDiretorioPublicRoutes(app,{supabaseAdmin:{from:()=>query} as any});
 const response=()=>({statusCode:200,body:null as any,status(n:number){this.statusCode=n;return this;},json(b:any){this.body=b;return this;},end(){return this;},setHeader(){return this;}});
 const invalid=response();await claim({params:{slug:'casa-teste'},body:{name:'A'}},invalid);
 assert.equal(invalid.statusCode,400);assert.match(invalid.body.error,/nome/i);
 const hidden=response();await photo({params:{slug:'casa-teste'},query:{}},hidden);assert.equal(hidden.statusCode,404);
});
