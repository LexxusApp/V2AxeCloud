type Intent={tenantId:string;userId:string;conversationId:string;draft:string;expires:number};
let pending:Intent|null=null;
export function setBirthdayChatIntent(tenantId:string,userId:string,conversationId:string,name:string){
  pending={tenantId,userId,conversationId,draft:`Feliz aniversário, ${name.split(' ')[0]}! Que seu novo ciclo seja de alegria, saúde e muito axé! 🎉`,expires:Date.now()+300000};
}
export function birthdayChatIntent(tenantId:string,userId:string){
  if(pending&&pending.expires<Date.now())pending=null;
  return pending?.tenantId===tenantId&&pending.userId===userId?pending:null;
}
export function takeBirthdayDraft(tenantId:string,userId:string,conversationId:string){
  const intent=birthdayChatIntent(tenantId,userId);if(intent?.conversationId!==conversationId)return '';
  pending=null;return intent.draft;
}
