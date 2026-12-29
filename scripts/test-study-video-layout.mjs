import {createServer} from 'vite';import react from '@vitejs/plugin-react';import {chromium} from 'playwright';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const app=fileURLToPath(new URL('../',import.meta.url)),root=path.join(app,'tests/fixtures/study-video-layout');
const output=path.join(app,'artifacts/study-video-layout');fs.mkdirSync(output,{recursive:true});
const server=await createServer({configFile:false,root,plugins:[{name:'mock-call-services',enforce:'pre',resolveId(source){if(source==='@livekit/components-react')return path.join(root,'livekit.tsx');if(source.endsWith('/authenticatedFetch'))return path.join(root,'auth.ts');if(source.endsWith('/supabase'))return path.join(root,'supabase.ts');}},react()],server:{host:'127.0.0.1',port:0,fs:{allow:[app]}},resolve:{dedupe:['react','react-dom']}});await server.listen();const origin=server.resolvedUrls.local[0];
const browser=await chromium.launch({headless:true});const errors=[];let passed=0;
try{
 const page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/study-video/**',route=>route.fulfill({contentType:'application/json',body:JSON.stringify(route.request().url().includes('/join')?{token:'test',url:'wss://test.invalid',canHost:true,room:{id:'test',title:'Sessão de estudos da casa'}}:{enabled:true,canHost:true,room:{id:'test',title:'Sessão de estudos da casa',participants:1}})}));
 for(const [width,height] of [[1920,960],[2560,1360],[1366,680],[1280,600],[1024,500],[960,440],[844,390],[390,844],[320,568]]){
  await page.setViewportSize({width,height});
  for(const scenario of [{people:1},{people:2},{people:6},{people:8},{people:6,screen:true},{people:6,panel:'chat'},{people:6,screen:true,panel:'chat'},{people:8,panel:'people',unlock:true}]){
   await page.goto(origin+'?people='+scenario.people+(scenario.screen?'&screen=1':'')+(scenario.unlock?'&unlock=1':''));
   await page.getByRole('button',{name:'Entrar na sessão',exact:true}).click();await page.locator('.sv-call').waitFor();
   if(scenario.panel)await page.getByRole('button',{name:scenario.panel==='chat'?'Chat':'Pessoas',exact:true}).click();
   const result=await page.evaluate(()=>{
    const call=document.querySelector('.sv-in-call'),rect=call.getBoundingClientRect();
    const tools=Array.from(document.querySelectorAll('.sv-controls button')).filter(el=>!!el.getClientRects().length);
    const invalid=tools.filter(el=>{const r=el.getBoundingClientRect();const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.top<0||r.bottom>innerHeight+1||r.left<0||r.right>innerWidth+1||!el.contains(hit)}).map(el=>el.getAttribute('aria-label')||el.textContent);
    const stage=document.querySelector('.sv-stage'),sr=stage.getBoundingClientRect(),controls=document.querySelector('.sv-controls').getBoundingClientRect();
    const side=document.querySelector('.sv-side'),sideRect=side.getBoundingClientRect();
    const tiles=Array.from(document.querySelectorAll('.sv-tile')).filter(el=>el.getClientRects().length);const tilesFit=tiles.every(el=>{const r=el.getBoundingClientRect();return r.height>1&&r.top>=sr.top-1&&r.bottom<=sr.bottom+1});
    const screen=document.querySelector('.sv-screen'),screenRect=screen?.getBoundingClientRect();
    const screenFits=!screen?.getClientRects().length||(screenRect.height>1&&screenRect.top>=sr.top-1&&screenRect.bottom<=controls.top+1);
    const chat=document.querySelector('.sv-chat form'),cr=chat?.getBoundingClientRect();
    return {invalid,screenFits,overflow:call.scrollHeight>call.clientHeight+1||call.scrollWidth>call.clientWidth+1,tilesFit,stageVisible:!!stage.getClientRects().length,controlsBottom:controls.bottom,sideBottom:sideRect.bottom,chatFits:!chat?.getClientRects().length||cr.bottom<=controls.top+1};
   });
   if(result.invalid.length||result.overflow||result.stageVisible&&!result.tilesFit||!result.chatFits||!result.screenFits)throw Error(JSON.stringify({width,height,scenario,result}));
   if(width===1920&&scenario.people===1)await page.screenshot({path:path.join(output,'desktop.png')});
   if(width===390&&scenario.screen&&!scenario.panel)await page.screenshot({path:path.join(output,'mobile.png')});
   passed++;
  }
  console.log('PASS: '+width+'×'+height+' — uma pessoa, grupos, páginas, tela e painéis; ferramentas visíveis.');
 }
 await page.setViewportSize({width: 1920, height: 960});
 await page.goto(origin+'?people=50&screen=1&subscriptions=1');
 await page.getByRole('button',{name:'Entrar na sessão',exact:true}).click();
 await page.waitForFunction(() => window.subscriptionCalls.length === 56);
 assert.equal(await page.locator('.sv-room').getAttribute('data-auto-subscribe'), 'false');
 const initial = await page.evaluate(() => window.subscriptionCalls);
 assert.equal(initial.filter(call => call.source === 'microphone' && call.desired).length, 49);
 assert.equal(initial.filter(call => call.source === 'screen_share_audio' && call.desired).length, 1);
 assert.equal(initial.filter(call => call.source === 'screen_share' && call.desired).length, 1);
 assert.deepEqual(initial.filter(call => call.source === 'camera').map(call => call.identity), ['person-1','person-2','person-3','person-4','person-5']);
 assert.ok(initial.every(call => call.desired));

 await page.getByRole('button', {name:'Próximos participantes'}).click();
 await page.waitForFunction(() => window.subscriptionCalls.length === 67);
 const pageChange = await page.evaluate(() => window.subscriptionCalls.slice(56));
 assert.deepEqual(pageChange.map(call => call.identity), Array.from({length: 11}, (_, i) => 'person-' + (i+1)));
 assert.ok(pageChange.slice(0, 5).every(call => call.source === 'camera' && !call.desired));
 assert.ok(pageChange.slice(5).every(call => call.source === 'camera' && call.desired));
 console.log('PASS: 50 participantes, todos os microfones assinados e somente as câmeras da página ativa.');

 if(errors.length)throw Error(JSON.stringify(errors));console.log('PASS: '+passed+' cenários do componente real sem controles ocultos ou rolagem da chamada.');
}finally{await browser.close();await server.close();}
