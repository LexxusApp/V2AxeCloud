import fs from 'node:fs';
import path from 'node:path';

function assetPath(outDir, name) {
  const root = path.resolve(outDir, 'assets');
  const target = path.resolve(outDir, name);
  if (!target.startsWith(root + path.sep)) throw Error('Arquivo fora dos assets gerados: ' + name);
  return target;
}

export function readPilotAssetHistory(outDir) {
  const file = outDir + '.asset-history.json';
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const root = path.join(outDir, 'assets');
  if (!fs.existsSync(root)) return [];
  const files = fs.readdirSync(root, {recursive: true}).filter(name => fs.statSync(path.join(root, name)).isFile())
    .map(name => 'assets/' + name.replaceAll('\\', '/'));
  return files.length ? [files] : [];
}

/** Mantém a versão atual e duas anteriores para abas abertas durante o deploy. */
export function retainPilotAssets(outDir, history, buildResult) {
  const builds = Array.isArray(buildResult) ? buildResult : [buildResult];
  const current = builds.flatMap(build => build.output.map(file => file.fileName))
    .filter(name => name.startsWith('assets/')).sort();
  if (!current.length) throw Error('O build não gerou os assets do painel.');
  const retained = [current, ...history.filter(files => files.slice().sort().join('\n') !== current.join('\n'))].slice(0, 3);
  const keep = new Set(retained.flat());
  for (const name of new Set(history.flat())) {
    const target = assetPath(outDir, name);
    if (!keep.has(name) && fs.existsSync(target)) fs.unlinkSync(target);
  }
  fs.writeFileSync(outDir + '.asset-history.json', JSON.stringify(retained));
}
