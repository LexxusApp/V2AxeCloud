import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../api');
let count = 0;
function verify(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) verify(filename);
    else if (/\.(?:ts|tsx)$/.test(filename)) {
      // Parse without importing modules or running cron jobs/provider requests.
      transformSync(fs.readFileSync(filename, 'utf8'), {
        loader: filename.endsWith('.tsx') ? 'tsx' : 'ts',
        format: 'esm', sourcefile: filename,
      });
      count++;
    }
  }
}
verify(root);
console.log(`[api:syntax] ${count} arquivos validados.`);
