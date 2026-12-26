/** Keep the private signature, but replace an internal SDK origin for the browser. */
export function receiptSignedUrl(signed:string,publicBase=String(process.env.VITE_SUPABASE_URL||'')):string{
  const url=new URL(signed);
  if(publicBase){const base=new URL(publicBase);url.protocol=base.protocol;url.hostname=base.hostname;url.port=base.port;}
  if(url.protocol!=='https:'||url.username||url.password||/^(localhost|127\.|0\.0\.0\.0|\[?::1\]?$)/i.test(url.hostname)){
    throw Error('Endereço público dos comprovantes indisponível.');
  }
  return url.href;
}
