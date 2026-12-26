// AxéCloud pilot granular authorization. Pure functions shared by edge checks
// and tests. Unknown administrative endpoints deny for delegated users.
export const PILOT_DELEGATION_TENANT='fad75b91-d2eb-4805-b5a3-c19e8a073bed';
export const PILOT_MODULE_KEYS=['members','giras','finance','cantina','inventory','communications','gallery','library','store','radar','care','care_records'];
const MATCH=[
 ['members',/^\/api\/(?:children(?:\/|$)|v1\/children(?:\/|$)|whatsapp\/resend-dados-acesso(?:\/|$))/],
 ['giras',/^\/api\/(?:events(?:\/|$)|event-guests(?:\/|$)|v1\/(?:events|preceitos|participacoes|frequencia|giras)(?:\/|$))/],
 ['finance',/^\/api\/(?:transactions(?:\/|$)|v1\/(?:financial|financeiro)(?:\/|$))/],
 ['cantina',/^\/api\/v1\/cantina(?:\/|$)/],
 ['inventory',/^\/api\/(?:inventory(?:\/|$)|v1\/inventory(?:\/|$))/],
 ['communications',/^\/api\/(?:notices(?:\/|$)|notifications(?:\/|$)|v1\/chat(?:\/|$)|whatsapp\/(?:send|resend-dados-acesso|dispatch|status|history|logs)(?:\/|$)|push-(?:broadcast|direct)(?:\/|$))/],
 ['gallery',/^\/api\/v1\/gallery(?:\/|$)/],
 ['library',/^\/api\/(?:library(?:\/|$)|v1\/(?:library|fundamentos)(?:\/|$))/],
 ['store',/^\/api\/(?:store(?:\/|$)|loja-pedidos(?:\/|$)|v1\/store(?:\/|$))/],
 ['radar',/^\/api\/(?:v1\/radar(?:\/|$)|v1\/gestao\/radar(?:\/|$)|v1\/settings\/(?:directory-profile|directory-publicacoes|terreiro-servicos)(?:\/|$))/],
];
const OWNER_ONLY=[
 /^\/api\/(?:admin|admin-console|cron|webhooks|v1\/cron|v1\/account|v1\/subscription|v1\/settings|v1\/onboarding|v1\/founder-program)(?:\/|$)/,
 /^\/api\/(?:whatsapp\/(?:config|templates|connect|disconnect)|v1\/(?:financial|financeiro)\/(?:pix(?:-config)?|configuracoes-pix|subscription|billing))(?:\/|$)/,
];
const PERSONAL=[
 /^\/api\/v1\/(?:support|telemetry\/failure)(?:\/|$)/,
 /^\/api\/(?:v1\/filho|v1\/obrigacao-pdf|push-subscribe)(?:\/|$)/,
 /^\/api\/(?:auth\/|v1\/auth\/)/,
];
const PUBLIC=[
 /^\/api\/(?:ping|health|health-check|public-config|tenant-info|plans)(?:\/|$)/,
 /^\/api\/v1\/(?:public|landing|app-build)(?:\/|$)/,
 /^\/api\/metrics\/public-visit(?:\/|$)/,
];
export function classifyPilotDelegatedOperation(path,method='GET',body=undefined){
 const clean=String(path||'/').split('?')[0];
 const verb=String(method).toUpperCase();
 const normalizedPath=clean.replace(/\/+$/,'')||'/';
 // Reading the global notice needs no delegated module grant. The handler
 // still requires a valid session; publishing remains admin-only.
 if(normalizedPath==='/api/system/maintenance-notice'&&['GET','HEAD'].includes(verb))return {type:'public'};
 if(normalizedPath==='/api/v1/night-mode/status'&&verb==='GET')return {type:'public'};
 if(normalizedPath==='/api/v1/members/self-registration/link'&&verb==='POST')return {type:'module',module:'members',level:'gerenciar'};
 if(/^\/api\/v1\/relatorios(?:\/|$)/.test(normalizedPath))return {type:'personal'};
 // These handlers revalidate their own union of care/records/finance grants.
 if(normalizedPath==='/api/v1/consultas/bootstrap'&&verb==='GET')return {type:'personal'};
 if(normalizedPath==='/api/v1/consultas/stock-balances'&&verb==='GET')return {type:'module',module:'inventory',level:'visualizar'};
 if(/^\/api\/v1\/portal-consulente\//.test(normalizedPath))return {type:'public'};
 if(normalizedPath==='/api/v1/consultas/actions'&&verb==='POST'){
  const action=String(body?.action||'');
  return {type:'module',module:['note.save','encounter.register'].includes(action)?'care_records':action.startsWith('charge.')?'finance':'care',level:'gerenciar'};
 }
 if(/^\/api\/v1\/consulentes(?:\/|$)/.test(normalizedPath))return {type:'module',module:normalizedPath.endsWith('/prontuario')?'care_records':'care',level:verb==='GET'?'visualizar':'gerenciar'};
 if((normalizedPath==='/api/v1/birthdays'||normalizedPath==='/api/v1/birthdays/inbox')&&verb==='GET')return {type:'personal'};
 if(/^\/api\/v1\/birthdays\/inbox\/[0-9a-f-]{36}\/read$/.test(normalizedPath)&&verb==='PATCH')return {type:'personal'};
 if(normalizedPath.startsWith('/api/v1/birthdays/deliveries'))return {type:'module',module:'communications',level:verb==='GET'?'visualizar':'gerenciar'};
 // Participation belongs to the member's own space, independently of any
 // delegated management grant. The video API still checks the pilot and link.
 if(normalizedPath==='/api/study-video/access'&&verb==='GET')return {type:'personal'};
 if(normalizedPath==='/api/study-video/join'&&verb==='POST')return {type:'personal'};
 if(/^\/api\/study-video\/(?:rooms|end|mute)$/.test(normalizedPath))return {type:'blocked',reason:'Somente o zelador pode gerenciar esta sessão.'};
 if(normalizedPath==='/api/v1/chat/conversations'&&verb==='POST'&&body?.type==='group')return {type:'module',module:'communications',level:'gerenciar'};
 if(normalizedPath==='/api/push-direct'&&verb==='POST'&&body?.obligationId!==undefined)return {type:'module',module:'giras',level:'gerenciar'};
 if(clean==='/api/v1/event-banner'&&verb==='POST')return {type:'module',module:'giras',level:'gerenciar'};
 if(/^\/api\/v1\/obrigacao-pdf(?:\/|$)/.test(clean)&&!['GET','HEAD','OPTIONS'].includes(verb))return {type:'module',module:'giras',level:'gerenciar'};
 if(clean==='/api/whatsapp/send'&&String(method).toUpperCase()==='POST'){
  const messageModules={dados_acesso:'members',cobranca_mensalidade:'finance',cobranca_cantina:'cantina',aviso_gira:'giras',aviso_obrigacao:'giras'};
  const module=messageModules[body?.tipo];
  if(module)return {type:'module',module,level:'gerenciar'};
 }
 const radarDirectory=MATCH.find(([key,re])=>key==='radar'&&re.test(clean));
 if(radarDirectory)return {type:'module',module:'radar',level:['GET','HEAD','OPTIONS'].includes(String(method).toUpperCase())?'visualizar':'gerenciar'};
 if(OWNER_ONLY.some(re=>re.test(clean)))return {type:'blocked',reason:'Apenas o zelador titular pode acessar esta função.'};
 if(PERSONAL.some(re=>re.test(clean)))return {type:'personal'};
 if(PUBLIC.some(re=>re.test(clean)))return {type:'public'};
 const entry=MATCH.find(([,pattern])=>pattern.test(clean));
 if(!entry)return {type:'blocked',reason:'Esta função não está disponível para acessos delegados.'};
 return {type:'module',module:entry[0],level:['GET','HEAD','OPTIONS'].includes(String(method).toUpperCase())?'visualizar':'gerenciar'};
}
export function grantAllows(permissions,module,level){
 if(!PILOT_MODULE_KEYS.includes(module)||!['visualizar','gerenciar'].includes(level))return false;
 const value=permissions&&typeof permissions==='object'&&!Array.isArray(permissions)?permissions[module]:null;
 return value==='gerenciar'||(level==='visualizar'&&value==='visualizar');
}

