# Interfaces atuais na VPS

O painel moderno depende de `api/lib/vpsInterfaceRoutes.ts`, registrado antes dos parsers de corpo em `api/index.ts`. Ele reaproveita os controles de identidade e permissões do módulo Fetch da interface; não requer Worker Cloudflare ou HTMLRewriter. As chamadas internas vão para o Express local, sem passar novamente pelo domínio público.

Os documentos modernos ficam em `artifacts/pilot-release-20261101/dist/index.html` (zeladoria) e `member/index.html` (membros). O login permanece em `dist`; o bootstrap renova apenas os cookies de seleção da interface a partir da sessão existente. A chave local persistente `.interface-cookie-secret` precisa ser preservada, com modo 600 e fora do Git.

O Nginx deve encaminhar `/assets/pilot-20261101/` e `/assets/member-pilot-20261102/` ao Express, pois o acesso aos arquivos exige os cookies assinados. Não usar o alias de `dist/assets` para esses dois prefixos. Documentos privados não podem entrar em cache público.

Exceção: incluir `deploy/nginx/app-metadata.locations.conf` no servidor HTTPS do domínio principal. Ele serve os dois `pilot-version.json`, `/build-info.json`, `/api/v1/app-build` e os dois nomes de manifesto diretamente dos arquivos atuais. São metadados públicos. Assim continuam disponíveis durante reinicializações da API. `/api/v1/app-build` deve ficar sem Worker: o ID precisa coincidir com o HTML e o JavaScript publicados em `dist`, evitando avisos de atualização repetidos.

O comando de deploy precisa compilar os dois painéis com `node scripts/build-pilot-interface.mjs`, além do app de login. Os scripts de build preservam os arquivos anteriores para abas abertas. O deploy deve recusar uma árvore da VPS com alterações pendentes; `git reset --hard` pode apagar correções ainda não sincronizadas.

As rotas do painel/login/arquivos que eram atendidas pelos Workers foram configuradas sem Worker em 22/11/2026. Cloudflare pode continuar como DNS/proxy; a interface do aplicativo é executada e autorizada na VPS. Não confundir isso com a migração de outros serviços, como marketing e prospecção.

Validação: `npm run lint:release` e `npx tsx --test tests/vpsInterfaceRoutes.test.ts tests/pilotInterface.test.ts tests/memberPilot.test.ts tests/pilotCoAdminModeSwitch.test.ts tests/pilotCoAdminAuthorization.test.mjs tests/pilotApi.test.mjs tests/efiPilotOwnerConfig.test.ts`.
