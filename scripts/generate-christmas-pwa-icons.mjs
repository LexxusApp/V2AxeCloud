/** Export the approved Christmas mark for the existing installed PWA.
 * New URLs let browsers detect icon changes without changing the app identity.
 * Usage: node scripts/generate-christmas-pwa-icons.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const source=path.join(root,'public/brand/trident-christmas-wide-20261210.png');
// Remove only transparent side padding; all solid artwork is inside this frame.
const mark=await sharp(source).extract({left:240,top:40,width:960,height:1140}).png().toBuffer();
const files=[];
for(const purpose of ['any','maskable']) {
  for(const size of purpose==='any'?[32,48,192,512]:[192,512]) {
    // Keep the visible mark inside the maskable safe circle; validate the exported pixels.
    const height=Math.round(size*(purpose==='maskable'?.78:.80));
    const foreground=await sharp(mark).resize({height}).png().toBuffer();
    const name=`pwa-christmas-20261210-v2-${purpose==='maskable'?'maskable-':''}${size}.png`;
    await sharp({create:{width:size,height:size,channels:4,background:'#050505'}})
      .composite([{input:foreground,gravity:'centre'}]).png().toFile(path.join(root,'public',name));
    files.push(name);
  }
}
console.log(JSON.stringify({generated:files}));
