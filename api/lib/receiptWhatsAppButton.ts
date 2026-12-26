const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function receiptWhatsAppButton(raw:Record<string,unknown>):{action:'view'|'approve';id:string}|null{
  const type=String(raw.type||'');
  const payload=type==='button'?(raw.button as any)?.payload:type==='interactive'?(raw.interactive as any)?.button_reply?.id:null;
  const match=/^acrec:(view|approve):([0-9a-f-]{36})$/.exec(String(payload||''));
  return match&&uuid.test(match[2])?{action:match[1] as 'view'|'approve',id:match[2]}:null;
}
