// One real Chromium peer cross-checks RTP loss against browser statistics.
import fs from 'node:fs';import http from 'node:http';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),phase=process.argv[3],peerId=Number(process.argv[4]),token=config.phases[phase].tokens[String(peerId)];
const sdk=fs.readFileSync(require.resolve('livekit-client').replace(/livekit-client\.(esm|umd)\.js$/,'livekit-client.umd.js'));
const server=http.createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/sdk.js'?'application/javascript':'text/html');res.end(req.url==='/sdk.js'?sdk:'<!doctype html><body><script src="/sdk.js"></script>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required','--mute-audio','--use-file-for-fake-video-capture='+process.env.CAPACITY_FAKE_VIDEO,'--use-file-for-fake-audio-capture='+process.env.CAPACITY_FAKE_AUDIO]});
try{
 const context=await browser.newContext({permissions:['camera','microphone'],viewport:{width:1920,height:1080}}),page=await context.newPage();await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.evaluate(async({token,url,relay})=>{
  const L=LivekitClient;window.reconnects=0;window.disconnects=0;window.failures=0;window.r=new L.Room({adaptiveStream:true,dynacast:true,videoCaptureDefaults:{resolution:L.VideoPresets.h540.resolution},publishDefaults:{videoCodec:'vp8',simulcast:true,dtx:true},audioCaptureDefaults:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
  window.selectVideos=()=>{const peers=[...r.remoteParticipants.values()].sort((a,b)=>a.identity.localeCompare(b.identity));let pageIndex=0;try{const m=JSON.parse(r.metadata||'{}');if(m.startAt)pageIndex=Math.max(0,Math.floor((Date.now()-m.startAt)/60000));}catch{}const chosen=new Set(Array.from({length:6},(_,k)=>peers[(pageIndex*6+k)%Math.max(1,peers.length)]?.identity));for(const p of peers)for(const pub of p.trackPublications.values()){if(pub.kind==='video'){pub.setSubscribed(chosen.has(p.identity));}else pub.setSubscribed(true);}};
  r.on(L.RoomEvent.TrackPublished,()=>selectVideos());r.on(L.RoomEvent.ParticipantConnected,()=>selectVideos());r.on(L.RoomEvent.TrackSubscriptionFailed,()=>window.failures++);r.on(L.RoomEvent.Reconnecting,()=>window.reconnects++);r.on(L.RoomEvent.Disconnected,()=>window.disconnects++);
  r.on(L.RoomEvent.TrackSubscribed,t=>{const el=t.attach();el.muted=true;if(t.kind==='video'){el.style.width='640px';el.style.height='360px';el.style.display='inline-block';el.style.objectFit='contain';}else{el.style.display='none';}document.body.style.margin='0';document.body.appendChild(el);});r.on(L.RoomEvent.TrackUnsubscribed,t=>{for(const el of t.detach())el.remove();});
  await r.connect(url,token,{autoSubscribe:false,rtcConfig:{iceTransportPolicy:relay?'relay':'all'}});await r.localParticipant.setMicrophoneEnabled(true);await r.localParticipant.setCameraEnabled(true);selectVideos();setInterval(selectVideos,5000);
 },{token,url:config.url,relay:phase==='relay'});
 console.log(JSON.stringify({event:'joined',id:peerId,browser:true,phase}));
 let startAt;const deadline=Date.now()+900000;
 while(Date.now()<deadline){startAt=await page.evaluate(()=>{try{return JSON.parse(r.metadata||'{}').startAt}catch{return null}});if(startAt)break;await new Promise(r=>setTimeout(r,1000));}if(!startAt)throw Error('Browser barrier timeout');
 const wait=startAt-Date.now();if(wait>0)await new Promise(r=>setTimeout(r,wait));
 await page.evaluate(()=>{window.baseline={};});
 const sample=async()=>page.evaluate(async()=>{
  const tracks=[];for(const p of r.remoteParticipants.values())for(const pub of p.trackPublications.values())if(pub.track){const report=await pub.track.getRTCStatsReport();report?.forEach(s=>{if(s.type==='inbound-rtp'&&!report.get(s.codecId)?.mimeType?.endsWith('/rtx')){const old=window.baseline[s.id]||{};tracks.push({key:s.id,kind:s.kind,received:Math.max(0,(s.packetsReceived||0)-(old.received||0)),lost:Math.max(0,(s.packetsLost||0)-(old.lost||0)),framesDecoded:Math.max(0,(s.framesDecoded||0)-(old.framesDecoded||0)),framesDropped:Math.max(0,(s.framesDropped||0)-(old.framesDropped||0)),freezeCount:Math.max(0,(s.freezeCount||0)-(old.freezeCount||0)),bytesReceived:s.bytesReceived||0,totalSamplesReceived:s.totalSamplesReceived||0,concealedSamples:s.concealedSamples||0,jitterBufferDelay:s.jitterBufferDelay||0,jitterBufferEmittedCount:s.jitterBufferEmittedCount||0,framesPerSecond:s.framesPerSecond,width:s.frameWidth,height:s.frameHeight,jitterMs:(s.jitter||0)*1000});}});}
  const paths=[];for(const tr of [r.engine?.pcManager?.publisher,r.engine?.pcManager?.subscriber])if(tr?.pc){const st=await tr.pc.getStats();st.forEach(s=>{if(s.type==='transport'&&s.selectedCandidatePairId){const pair=st.get(s.selectedCandidatePairId),c=st.get(pair?.localCandidateId);paths.push({type:c?.candidateType,protocol:c?.protocol,relayProtocol:c?.relayProtocol,url:c?.url,rttMs:(pair?.currentRoundTripTime||0)*1000});}});}
  return {tracks,paths,state:r.state,reconnects:window.reconnects,disconnects:window.disconnects,subscriptionErrors:window.failures};
 });
 const base=await sample();await page.evaluate(tracks=>{for(const t of tracks)baseline[t.key]=t;},base.tracks);
 console.log(JSON.stringify({event:'measurement',startAt,browser:true}));
 const history=[];while(Date.now()<startAt+config.duration*1000){await new Promise(r=>setTimeout(r,10000));const s=await sample();history.push(s);console.log(JSON.stringify({event:'sample',browser:true,elapsedSec:(Date.now()-startAt)/1000,activeAudio:s.tracks.filter(t=>t.kind==='audio').length,activeVideo:s.tracks.filter(t=>t.kind==='video').length}));}
 const final=await sample();console.log(JSON.stringify({event:'final',browser:true,elapsedSec:(Date.now()-startAt)/1000,stats:final,history}));
}finally{await browser.close();await new Promise(r=>server.close(r));}
