export const MEMBER_SELF_REGISTRATION_NOTICE_TEMPLATE={
  name:'axecloud_membro_autocadastro_zelador_v1',
  language:'pt_BR',
  category:'UTILITY',
  components:[
    {type:'HEADER',format:'TEXT',text:'Novo autocadastro de membro'},
    {type:'BODY',text:[
      'Um membro concluiu o cadastro pelo link da casa.',
      '',
      '*Casa:* {{1}}',
      '*Membro:* {{2}}',
      '*WhatsApp:* {{3}}',
      '',
      'O cadastro foi concluído e o acesso está liberado. Confira os dados na ficha do membro pelo painel.',
    ].join('\n'),example:{body_text:[['Ylè Asè Aforiba','Maria da Silva','+55 11 99999-9999']]}},
    {type:'FOOTER',text:'Mensagem automática do AxéCloud. Não responda.'},
    {type:'BUTTONS',buttons:[{type:'URL',text:'Ver membros da casa',url:'https://axecloud.com.br/dashboard?tab=children'}]},
  ],
};

const clean=(value:unknown)=>String(value||'').replace(/\s+/g,' ').trim().slice(0,120);
export function memberSelfRegistrationNoticeComponents(house:unknown,member:unknown,phone:unknown){
  return [{type:'body' as const,parameters:[house||'Sua casa',member||'Membro',phone].map(value=>({type:'text' as const,text:clean(value)}))}];
}
