export const dispatchDefaults={enviosAtivos:true,notifAcesso:true,notifGiras:true,notifFinanceiro:true,notifCantina:false,notifObrigacoes:false,notifComunicados:true,notifReza:true,notifAniversarios:true,notifLoja:true,notifBiblioteca:true,notifGaleria:true,notifComprovantes:true,notifAssinatura:true,monthlyCadenceConfigured:false,monthlyBeforePerWeek:0,monthlyAfterPerWeek:0};
export type DispatchPreferences=typeof dispatchDefaults;
export type DispatchKey=keyof DispatchPreferences;
export function normalizeDispatchPreferences(metadata:unknown):DispatchPreferences{
 const raw=metadata&&typeof metadata==='object'?(metadata as any).preferences||{}:{};const result={...dispatchDefaults};
 for(const key of Object.keys(result) as DispatchKey[]){const value=raw[key];if(typeof dispatchDefaults[key]==='boolean'){if(typeof value==='boolean')(result as any)[key]=value;}else if(Number.isInteger(value)&&value>=0&&value<=3)(result as any)[key]=value;}
 return result;
}
export function dispatchPreferenceForType(tipo:string):DispatchKey|null{
 const t=String(tipo||'').toLowerCase();
 if(t==='membro_autocadastro_zelador')return 'enviosAtivos';
 if(/otp|forgot_password|recuperar_senha|codigo_verificacao|receipt_review_reply|receipt_review_controls/.test(t))return null;
 if(/receipt_review|comprovante/.test(t))return 'notifComprovantes';
 if(/assinatura|subscription|^billing(?:_|$)/.test(t))return 'notifAssinatura';
 if(/dados_acesso|acesso_membro|acesso_filho|credentials/.test(t))return 'notifAcesso';
 if(/cantina/.test(t))return 'notifCantina';
 if(/obriga|preceito/.test(t))return 'notifObrigacoes';
 if(/gira|convite_evento|calendar|evento/.test(t))return 'notifGiras';
 if(/reza|oracao/.test(t))return 'notifReza';
 if(/loja|store|pedido/.test(t))return 'notifLoja';
 if(/mensalidade|cobranca|financeiro|billing|pagamento_confirmado/.test(t))return 'notifFinanceiro';
 if(/transmissao|mural|broadcast|comunicado/.test(t))return 'notifComunicados';
 if(/aniversario|birthday/.test(t))return 'notifAniversarios';
 if(/reza|oracao/.test(t))return 'notifReza';
 if(/loja|store|pedido/.test(t))return 'notifLoja';
 if(/biblioteca|library/.test(t))return 'notifBiblioteca';
 if(/galeria|gallery/.test(t))return 'notifGaleria';
 return null;
}
export function dispatchIsEnabled(p:DispatchPreferences,tipo:string):boolean{
 const key=dispatchPreferenceForType(tipo);return key===null||p.enviosAtivos===true&&p[key]===true&&(key!=='notifComprovantes'||p.notifFinanceiro===true);
}
export function monthlyReminderDay(due:string,today:string,before:number,after:number):boolean{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!/^\d{4}-\d{2}-\d{2}$/.test(today))return false;
 const days=Math.round((Date.parse(today+'T12:00:00Z')-Date.parse(due+'T12:00:00Z'))/86400000),count=days>0?after:before;
 if(!Number.isInteger(count)||count<1||count>3)return false;
 const offset=days>0?(days-1)%7:(-days)%7;return Array.from({length:count},(_,i)=>Math.floor(i*7/count)).includes(offset);
}
