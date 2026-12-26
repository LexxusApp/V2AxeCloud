import { execFileSync } from 'node:child_process';

console.log('🚀 Iniciando deploy na VPS AxéCloud (axecloud-vps)...');

try {
  const remoteCmd = [
    'set -e',
    'cd /var/www/axecloud',
    'echo "[deploy] Puxando atualizacoes do Git..."',
    // Never erase repairs made directly on the VPS with reset --hard.
    'test -z "$(git status --porcelain --untracked-files=normal)" || { echo "Deploy interrompido: existem alterações na VPS que precisam ser preservadas e sincronizadas." >&2; exit 1; }',
    'git fetch origin main',
    'git merge --ff-only origin/main',
    'echo "[deploy] Verificando dependencias..."',
    'npm install --prefer-offline --no-audit',
    'echo "[deploy] Construindo frontend..."',
    'npm run lint:release',
    'npm run test:financeiro',
    'docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < deploy/sql/verify-financial-security.sql',
    'npm run build',
    'node scripts/verify-app-build.mjs dist',
    'node scripts/build-pilot-interface.mjs',
    'test -s artifacts/pilot-release-20261101/dist/index.html',
    'test -s artifacts/pilot-release-20261101/dist/member/index.html',
    'test -s api/lib/vpsInterfaceRoutes.ts',
    'echo "[deploy] Recarregando PM2..."',
    'node scripts/verify-api-syntax.mjs',
    'pm2 reload axecloud-api',
    'curl -fsS --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:3000/api/health',
    'curl -fsS http://127.0.0.1:3000/assets/pilot-20261101/pilot-version.json',
    'node scripts/verify-marketing-public-assets.mjs https://axecloud.com.br',
    'pm2 status'
  ].join(' && ');

  execFileSync('ssh', ['-o', 'BatchMode=yes', 'axecloud-vps', remoteCmd], { stdio: 'inherit' });
  console.log('\n✅ Deploy na VPS concluído e verificado.');
} catch (err) {
  console.error('\n❌ Erro durante o deploy na VPS:', err.message);
  process.exit(1);
}
