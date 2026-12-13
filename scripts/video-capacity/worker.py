import json,os,pathlib,subprocess,time,threading,re,statistics,sys,signal
root=pathlib.Path(__file__).resolve().parent;out=pathlib.Path(os.environ['RUNNER_TEMP'])/'capacity-results';out.mkdir(exist_ok=True)
shard=int(os.environ['CAPACITY_SHARD']);config=json.loads(os.environ.pop('CAPACITY_CONFIG'));assert config['duration'] in (180,600) and config['id']==os.environ['EXPECTED_BENCHMARK'] and set(config['phases'])<=set(['direct','relay'])
private=pathlib.Path(os.environ['RUNNER_TEMP'])/'capacity-private.json';private.write_text(json.dumps(config));private.chmod(0o600)
def system():
 cpu=list(map(int,pathlib.Path('/proc/stat').read_text().splitlines()[0].split()[1:]));memory={a.split(':')[0]:int(a.split()[1]) for a in pathlib.Path('/proc/meminfo').read_text().splitlines()};lines=pathlib.Path('/proc/net/snmp').read_text().splitlines();udp={}
 for i,line in enumerate(lines[:-1]):
  if line.startswith('Udp:'):udp=dict(zip(line.split()[1:],map(int,lines[i+1].split()[1:])));break
 net={}
 for line in pathlib.Path('/proc/net/dev').read_text().splitlines()[2:]:
  name,values=line.split(':');v=values.split()
  if name.strip()!='lo':net[name.strip()]={'rx':int(v[0]),'tx':int(v[8])}
 return time.monotonic(),cpu,memory['MemAvailable']/1024,udp,sum(v['rx'] for v in net.values()),sum(v['tx'] for v in net.values())
results=[]
try:
 for phase in config['phases']:
  if phase=='relay':
   # Only this ephemeral VM: block UDP to the SFU so relay must use TURNS/TCP.
   subprocess.run(['sudo','iptables','-A','OUTPUT','-p','udp','-d','185.185.82.190','-j','REJECT'],check=True)
  phaseconfig=config['phases'][phase];tokenfile=private.with_name('tokens.json');tokenfile.write_text(json.dumps(phaseconfig['tokens']));tokenfile.chmod(0o600)
  cmd=[str(root/'capacity-generator'),'-participants','50','-first',str(shard*10),'-count',str(9 if shard==4 else 10),'-videos','50','-audios','50','-resolution','study','-seconds',str(config['duration']),'-slots','6','-rotate','-room',phaseconfig['room'],'-tokens',str(tokenfile)]
  if phase=='relay':cmd+=['-relay']
  env={**os.environ,'LIVEKIT_URL':config['url'],'GOMEMLIMIT':'4GiB','GOMAXPROCS':'4'};procs=[];events=[];samples=[];reasons=[];measurement=[False]
  def capture(proc,label):
   with (out/f'{phase}-{label}.jsonl').open('w') as log:
    for line in proc.stdout:
     line=re.sub(r'eyJ[A-Za-z0-9_.-]+','[REDACTED_TOKEN]',line);log.write(line);log.flush()
     try:
      e=json.loads(line)
      if 'event' in e:
       events.append({**e,'source':label})
       if e['event']=='measurement':measurement[0]=True
     except Exception:pass
  if shard==4:procs.append(('browser',subprocess.Popen(['node',str(root/'witness.mjs'),str(private),phase],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,env=env,start_new_session=True)))
  procs.append(('go',subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,env=env,start_new_session=True)))
  threads=[]
  for label,p in procs:
   t=threading.Thread(target=capture,args=(p,label),daemon=True);t.start();threads.append(t)
  before=system();udpbase=before[3];began=time.monotonic();bad=0
  while any(p.poll() is None for _,p in procs):
   time.sleep(5);now=system();dt=now[0]-before[0];d=[a-b for a,b in zip(now[1],before[1])];total=sum(d[:8]);entry={'at':time.time(),'measurement':measurement[0],'cpuPct':100*(total-d[3]-d[4])/max(1,total),'availableMiB':now[2],'stealPct':100*d[7]/max(1,total),'rxMbps':(now[4]-before[4])*8/dt/1e6,'txMbps':(now[5]-before[5])*8/dt/1e6,'udpErrors':{k:now[3].get(k,0)-udpbase.get(k,0) for k in ['InErrors','RcvbufErrors','SndbufErrors']}};samples.append(entry);before=now
   issue=entry['cpuPct']>85 or entry['availableMiB']<2048;bad=bad+1 if issue else 0
   if bad>=4:reasons.append('generator-resource-guard')
   if time.monotonic()-began>1500:reasons.append('phase-timeout')
   if any(p.poll() not in (None,0) for _,p in procs):reasons.append('generator-exit')
   if reasons:
    for _,p in procs:
     if p.poll() is None:os.killpg(p.pid,signal.SIGTERM)
    break
  for _,p in procs:p.wait(timeout=30)
  for t in threads:t.join(timeout=15)
  measured=[x for x in samples if x['measurement']];cpu=sorted(x['cpuPct'] for x in measured);valid=bool(cpu) and not reasons and cpu[min(len(cpu)-1,int(len(cpu)*.95))]<80 and min(x['availableMiB'] for x in measured)>2048 and all(not any(x['udpErrors'].values()) for x in measured)
  result={'shard':shard,'phase':phase,'validGenerator':valid,'guardReasons':reasons,'cores':os.cpu_count(),'metrics':samples,'events':events,'exitCodes':{label:p.returncode for label,p in procs}}
  (out/f'{phase}-summary.json').write_text(json.dumps(result));results.append({'phase':phase,'validGenerator':valid,'cpuP95':cpu[min(len(cpu)-1,int(len(cpu)*.95))] if cpu else None,'finals':len([e for e in events if e['event']=='final'])});print(json.dumps(results[-1]),flush=True)
  if reasons:break
  time.sleep(20)
finally:
 private.unlink(missing_ok=True);private.with_name('tokens.json').unlink(missing_ok=True)
 subprocess.run(['sudo','iptables','-D','OUTPUT','-p','udp','-d','185.185.82.190','-j','REJECT'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
(out/'summary.json').write_text(json.dumps(results));sys.exit(0 if len(results)==len(config['phases']) and all(r['validGenerator'] for r in results) else 1)
