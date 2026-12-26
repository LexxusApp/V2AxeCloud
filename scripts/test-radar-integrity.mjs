import {spawnSync} from 'node:child_process';
const suites=['pilotRadar','pilotRadarWriter','pilotRadarRender','radarOptionalFields','radarPublicProfileConsistency','diretorioOwnerPublication','delegatedRadarAccess','radarAuditRegression'];
const r=spawnSync(process.execPath,['--import','tsx','--test',...suites.map(s=>`tests/${s}.test.ts`)],{stdio:'inherit'});process.exitCode=r.status??1;
