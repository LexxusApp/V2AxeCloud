import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
export function verifyAppBuild(directory){
 const metadata=JSON.parse(fs.readFileSync(path.join(directory,'build-info.json'),'utf8'));
 const id=String(metadata.buildId||'').trim();
 const html=fs.readFileSync(path.join(directory,'index.html'),'utf8');
 const embedded=html.match(/<meta\s+name="axecloud-build"\s+content="([^"]+)"/i)?.[1];
 if(!id||id==='dev'||embedded!==id)throw Error('Refusing publication: build-info.json and compiled HTML must have the same production build ID.');
 const assets=path.join(directory,'assets');
 if(!fs.readdirSync(assets).filter(file=>file.endsWith('.js')).some(file=>fs.readFileSync(path.join(assets,file),'utf8').includes(id)))throw Error('Refusing publication: JavaScript bundle does not contain the declared build ID.');
 return metadata;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){console.log('Validated application build '+verifyAppBuild(path.resolve(process.argv[2]||'dist')).buildId);}
