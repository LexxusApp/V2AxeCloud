import os,json,pathlib,subprocess,time
root=pathlib.Path(os.environ['RUNNER_TEMP'])/'network-results';root.mkdir(exist_ok=True);c=json.loads(os.environ.pop('AXE_NETWORK_CONFIG'));key=root.parent/'iperf-public.pem';key.write_text(c['publicKey']);key.chmod(0o600);env={**os.environ,'IPERF3_PASSWORD':c['password']}
base=['iperf3','-c',c['host'],'-p',str(c['port']),'--username',c['user'],'--rsa-public-key-path',str(key),'--connect-timeout','5000','--json','--get-server-output','-P','4','-t','12']
cases=[('udp1200-400',['-R','-u','-l','1200','-b','100M','-w','4M']),('udp100-burst20ms',['-R','-u','-l','100','-b','25M','-w','4M','--pacing-timer','20000']),('udp1200-400-burst20ms',['-R','-u','-l','1200','-b','100M','-w','4M','--pacing-timer','20000'])]
try:
 for name,args in cases:
  p=subprocess.run(base+args,env=env,text=True,capture_output=True,timeout=35);(root/(name+'.json')).write_text(p.stdout);(root/(name+'.stderr')).write_text(p.stderr)
  try:
   d=json.loads(p.stdout);end=d.get('end',{});print(json.dumps({'case':name,'exit':p.returncode,'error':d.get('error'),'received':end.get('sum_received',end.get('sum')),'sent':end.get('sum_sent'),'cpu':end.get('cpu_utilization_percent')}),flush=True)
  except Exception:print(json.dumps({'case':name,'exit':p.returncode}),flush=True)
  time.sleep(3)
finally:key.unlink(missing_ok=True)
