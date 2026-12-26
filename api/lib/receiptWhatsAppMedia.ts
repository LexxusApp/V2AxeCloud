import type { SupabaseClient } from '@supabase/supabase-js';
import {deferNightOutbound} from './nightOutbound.js';

/** Upload private bytes to Meta; never publish receipt URLs or include them in logs. */
export async function sendReceiptWhatsAppMedia(sb:SupabaseClient,to:string,path:string,mime:string,caption:string):Promise<string>{
  const house=path.split('/')[0];
  const deferred=await deferNightOutbound({kind:'receipt_media',recipient:to,payload:{path,mime,caption},source:'receipt_review_media',tracking:{tenantId:/^[a-f0-9-]{36}$/i.test(house)?house:undefined}},sb);
  if(deferred)return 'night_'+deferred.nightQueueId;
  const token=String(process.env.WA_META_TOKEN||process.env.META_WHATSAPP_ACCESS_TOKEN||'').trim();
  const phone=String(process.env.WA_PHONE_NUMBER_ID||process.env.META_WHATSAPP_PHONE_NUMBER_ID||'').trim();
  const version=String(process.env.WA_BUSINESS_VERSION||process.env.META_WHATSAPP_API_VERSION||'v21.0').trim();
  if(!token||!phone)throw Error('Meta não configurada.');
  const file=await sb.storage.from('mensalidade-comprovantes').download(path);
  if(file.error||!file.data)throw Error('Não foi possível ler o comprovante privado.');
  let bytes:Buffer=Buffer.from(await file.data.arrayBuffer());
  if(!bytes.length||bytes.length>5*1024*1024)throw Error('Arquivo fora do limite permitido.');
  if(mime==='image/webp'){
    const {default:sharp}=await import('sharp');
    bytes=await sharp(bytes,{limitInputPixels:20_000_000}).png().toBuffer();mime='image/png';
    if(bytes.length>5*1024*1024){bytes=await sharp(bytes).flatten({background:'#fff'}).resize({width:3072,height:3072,fit:'inside',withoutEnlargement:true}).jpeg({quality:85}).toBuffer();mime='image/jpeg';}
    if(bytes.length>5*1024*1024)bytes=await sharp(bytes).resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).jpeg({quality:75}).toBuffer();
  }
  if(!['image/jpeg','image/png','application/pdf'].includes(mime)||bytes.length>5*1024*1024)throw Error('Formato de comprovante inválido.');
  const filename='comprovante.'+(mime==='application/pdf'?'pdf':mime==='image/png'?'png':'jpg');
  async function graph(endpoint:string,body:FormData|Record<string,unknown>){
    const response=await fetch(`https://graph.facebook.com/${version}/${phone}/${endpoint}`,{
      method:'POST',headers:{Authorization:'Bearer '+token,...(body instanceof FormData?{}:{'Content-Type':'application/json'})},
      body:body instanceof FormData?body:JSON.stringify(body),signal:AbortSignal.timeout(20_000),
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok||data.error)throw Error('A Meta não confirmou o envio do comprovante.');
    return data;
  }
  const upload=new FormData();upload.set('messaging_product','whatsapp');upload.set('type',mime);
  upload.set('file',new Blob([new Uint8Array(bytes)],{type:mime}),filename);
  const media=await graph('media',upload);if(!media.id)throw Error('A Meta não confirmou o arquivo.');
  const finalDeferred=await deferNightOutbound({kind:'receipt_media',recipient:to,payload:{path,mime,caption},source:'receipt_review_media',tracking:{tenantId:/^[a-f0-9-]{36}$/i.test(house)?house:undefined}},sb);
  if(finalDeferred)return 'night_'+finalDeferred.nightQueueId;
  const kind=mime==='application/pdf'?'document':'image';
  const result=await graph('messages',{messaging_product:'whatsapp',to,type:kind,
    [kind]:{id:media.id,caption:caption.slice(0,1000),...(kind==='document'?{filename}:{})}});
  const id=result.messages?.[0]?.id;if(!id)throw Error('A Meta não confirmou a mensagem.');return String(id);
}
