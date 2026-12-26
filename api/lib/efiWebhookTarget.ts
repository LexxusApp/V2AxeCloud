export const EFI_WEBHOOK_ORIGIN='https://efi.axecloud.com.br';
export const EFI_WEBHOOK_PATH='/api/webhooks/efi';
export const EFI_WEBHOOK_VPS_ADDRESS='185.185.82.190';

/** Only the dedicated, DNS-only VPS endpoint may receive bank callbacks. */
export function assertDirectEfiWebhookUrl(value:string):URL {
 const url=new URL(value);
 if(url.origin!==EFI_WEBHOOK_ORIGIN||url.pathname!==EFI_WEBHOOK_PATH||url.username||url.password||url.hash||!url.searchParams.get('secret')||[...url.searchParams.keys()].some(key=>!['secret','ignorar'].includes(key))||url.searchParams.getAll('secret').length!==1||url.searchParams.getAll('ignorar').length>1||url.searchParams.get('ignorar'))throw Error('Destino de webhook inválido.');
 return url;
}

export function buildDirectEfiWebhookUrl(secret:string):URL {
 if(!secret.trim())throw Error('Segredo de webhook não configurado.');
 const url=new URL(EFI_WEBHOOK_PATH,EFI_WEBHOOK_ORIGIN);url.searchParams.set('secret',secret);url.searchParams.set('ignorar','');return assertDirectEfiWebhookUrl(url.href);
}
