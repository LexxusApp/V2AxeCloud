import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import dotenv from 'dotenv';

export function automationJobs(mode,now=new Date()) {
 if(mode==='maintenance')return ['subscription-access','self-healing'];
 if(mode!=='dispatch')throw Error('Unknown automation mode');
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
 const hour=Number(parts.find(p=>p.type==='hour').value),minute=Number(parts.find(p=>p.type==='minute').value);
 const jobs=hour>=8&&hour<22?['night-outbound']:[];
 if(hour>=9&&hour<20)jobs.push('birthdays');
 if(hour===12&&minute<5)jobs.push('whatsapp-jobs');
 else if(hour>=12&&hour<=20&&minute%30<5)jobs.push('mensalidades');
 if(hour>=7&&hour<=21&&minute%30<5&&!(hour===12&&minute<5))jobs.push('gira-reminders');
 return jobs;
}
async function run() {
 const args=process.argv.slice(2),jobs=automationJobs(args[0]);
 if(args.includes('--dry-run')){console.log(JSON.stringify({mode:args[0],jobs,dryRun:true}));return;}
 const env=dotenv.parse(fs.readFileSync('.env'));
 if(!env.CRON_SECRET)throw Error('Cron authentication is unavailable');
 const port=Number(env.PORT||3000);if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid API port');
 let failed=false;
 await Promise.all(jobs.map(async job=>{
  try {
   const response=await fetch(`http://127.0.0.1:${port}/api/cron?job=${job}`,{headers:{Authorization:'Bearer '+env.CRON_SECRET},signal:AbortSignal.timeout(55*60*1000)});
   const result=await response.json();if(!response.ok||result.ok===false)throw Error('Cron request failed');
   console.log(JSON.stringify({at:new Date().toISOString(),job,status:response.status,ok:true,...(job==='birthdays'?{sent:result.sent,failed:result.failed,unknown:result.unknown,errors:result.errors}:{})}));
  } catch {failed=true;console.error(JSON.stringify({at:new Date().toISOString(),job,ok:false}));}
 }));
 if(failed)process.exitCode=1;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))run().catch(()=>{console.error('Automation could not complete');process.exitCode=1;});
