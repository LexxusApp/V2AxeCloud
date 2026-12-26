import fs from 'node:fs';
import path from 'node:path';
import {loadingStyles,loadingMarkup} from '../cloudflare/pilot-loading.js';
export function loadingDocument(script,title){return `<!doctype html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#133a2c"><meta name="robots" content="noindex,nofollow"><link rel="manifest" href="/manifest.webmanifest"><title>${title}</title><style>${loadingStyles}</style></head><body><div id="root">${loadingMarkup}</div><script type="module" src="${script}"></script></body></html>`;}
export function preloadPanel(dir,prefix){
 const file=path.join(dir,'index.html');
 const html=fs.readFileSync(file,'utf8');
 let assets=[];
 try{
  // Use a entrada deste documento, nunca o primeiro index de uma versão retida.
  const source=html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)?.[1];
  const indexJs=source?path.basename(new URL(source,'https://axecloud.com.br').pathname):null;
  if(indexJs){
   const code=fs.readFileSync(path.join(dir,'assets',indexJs),'utf8');
   const match=code.match(/__vite__mapDeps=.*?\[(.*?)]/);
   if(match){assets=JSON.parse('['+match[1]+']').map(d=>d.replace(/^assets\//,''));}
  }
 }catch{}
 if(!assets.length){
  try{assets=JSON.parse(fs.readFileSync(dir+'.asset-history.json','utf8'))[0].filter(name=>/^assets\/main-[\w-]+\.(js|css)$/.test(name)).map(name=>name.slice(7));}catch{}
 }
 const links=assets.map(name=>{
  if(name.endsWith('.js'))return `<link rel="modulepreload" href="${prefix}assets/${name}">`;
  if(name.endsWith('.css'))return `<link rel="stylesheet" href="${prefix}assets/${name}">`;
  return '';
 }).filter(Boolean).join('');
 fs.writeFileSync(file,html.replace('</head>',links+'</head>'));
}
