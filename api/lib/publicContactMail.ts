import nodemailer from 'nodemailer';
export type PublicContact={name:string;email:string;message:string};
export const PUBLIC_CONTACT_INBOX='axeagendado@gmail.com';
export const publicContactMailConfigured=()=>Boolean(process.env.SMTP_USER?.trim()&&process.env.SMTP_PASS?.trim());
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export async function sendPublicContactEmail(input:PublicContact):Promise<void>{
 const transport=nodemailer.createTransport({host:process.env.SMTP_HOST?.trim()||'smtp.gmail.com',port:Number(process.env.SMTP_PORT)||587,secure:Number(process.env.SMTP_PORT)===465,auth:{user:process.env.SMTP_USER?.trim(),pass:process.env.SMTP_PASS?.replace(/\s/g,'')},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000});
 const result=await transport.sendMail({from:{name:'AxéCloud · Contato do site',address:process.env.SMTP_USER!.trim()},to:PUBLIC_CONTACT_INBOX,replyTo:{name:input.name,address:input.email},subject:'[Contato pelo site AxéCloud] '+input.name,text:`Contato pelo site AxéCloud\n\nNome: ${input.name}\nE-mail: ${input.email}\n\nMensagem:\n${input.message}`,html:`<div style="font-family:Arial,sans-serif;color:#183d2c;line-height:1.6"><h2>Contato pelo site AxéCloud</h2><p><strong>Nome:</strong> ${escape(input.name)}<br><strong>E-mail:</strong> ${escape(input.email)}</p><p style="white-space:pre-wrap">${escape(input.message)}</p></div>`});
 if(!result.accepted?.some((address:unknown)=>String(address).toLowerCase()===PUBLIC_CONTACT_INBOX)||result.rejected?.length)throw Error('SMTP did not accept the contact message');
}
