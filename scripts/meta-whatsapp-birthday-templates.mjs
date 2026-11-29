// Provision templates only. This script never sends a customer message.
import {pathToFileURL} from 'node:url';
export const birthdayTemplates=[
  {name:'axecloud_aniversario_membro_v1',language:'pt_BR',category:'MARKETING',components:[
    {type:'BODY',text:'Feliz aniversário, {{1}}! 🎉\n\n{{2}} deseja a você um novo ciclo de alegria, saúde e muito axé!\n\nQue este dia seja cheio de carinho e boas energias.',example:{body_text:[['Maria','Terreiro Exemplo']]}},
    {type:'FOOTER',text:'Mensagem automática. Não responda.'},
  ]},
  {name:'axecloud_aniversarios_zelador_v1',language:'pt_BR',category:'MARKETING',components:[
    {type:'BODY',text:'Aniversariantes de hoje no {{1}}: {{2}}.\n\nCelebre com a corrente! A lista com fotos e a opção de enviar parabéns estão no início do painel AxéCloud.',example:{body_text:[['Terreiro Exemplo','Maria e João']]}},
    {type:'FOOTER',text:'Mensagem automática. Não responda.'},
  ]},
];
export async function birthdayTemplateStatus(submit=false){
  const token=process.env.WA_META_TOKEN||process.env.META_WHATSAPP_ACCESS_TOKEN,waba=process.env.WA_BUSINESS_ACCOUNT_ID||process.env.META_WHATSAPP_BUSINESS_ACCOUNT_ID||process.env.WA_WABA_ID;
  if(!token||!waba)throw Error('Configuração Meta indisponível.');
  const base='https://graph.facebook.com/'+(process.env.WA_BUSINESS_VERSION||process.env.META_WHATSAPP_API_VERSION||'v21.0')+'/';
  const graph=async(path,body)=>{
    const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
    const result=await response.json();if(!response.ok||result.error)throw Error('Falha no catálogo Meta: '+String(result.error?.code||response.status));return result;
  };
  const results=[];
  for(const template of birthdayTemplates){
    const lookup=async()=>{const result=await graph(waba+'/message_templates?'+new URLSearchParams({name:template.name,fields:'id,name,status,category,language,components,rejected_reason'}));return result.data?.find(row=>row.name===template.name&&row.language===template.language);};
    let current=await lookup(),action='existing';
    if(!current&&submit){await graph(waba+'/message_templates',template);current=await lookup();action='submitted';}
    if(current&&current.components.find(component=>component.type==='BODY')?.text!==template.components[0].text)throw Error('O conteúdo remoto do template difere da definição: '+template.name);
    results.push({name:template.name,status:current?.status||'NOT_CREATED',category:current?.category||template.category,action,rejectedReason:current?.rejected_reason});
  }
  return results;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.includes('--preview'))console.log(JSON.stringify(birthdayTemplates,null,2));
  else console.log(JSON.stringify(await birthdayTemplateStatus(process.argv.includes('--submit'))));
}
