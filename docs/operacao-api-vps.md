# Roteamento da API de produção

Em 14/11/2026, após a migração do Supabase para a VPS, uma sessão recém-criada era aceita pelo Auth e pela API da VPS, mas recebia 401 em `https://axecloud.com.br/api/tenant-info`. A rota pública genérica ainda enviava as chamadas ao contêiner antigo.

No Cloudflare, mantenha `axecloud.com.br/api/*` como rota **sem Worker**. Assim as chamadas chegam ao Nginx e ao processo `axecloud-api` da VPS, sem passar pela rota genérica do site. Os Workers com rotas mais específicas, como `/api/pilot/*` e `/api/prospecting/*`, continuam atendendo suas rotas.

`/api/v1/app-build*` é uma exceção: aponta para `axecloud-api-staging` porque esse endpoint consulta diretamente os assets do app público, sem chamar o contêiner. Seu `buildId` deve ser igual ao de `/build-info.json` no domínio público. Reaplicar `wrangler.api-container.jsonc` pode reatribuir `/api/*` ao Worker; confirme o roteamento depois de qualquer deploy desse Worker.

Para validar: teste a tela `/entrar`, obtenha uma sessão nova com uma conta de teste e confirme que `/api/tenant-info?userId=…` retorna 200 com seu token. Teste também a renovação da sessão. Não registre tokens nem senhas na saída.

A interface piloto usa `API_ORIGIN=vps` para buscar a API na origem pelo transporte de `cloudflare/pilot-api.js`. Essa configuração também se aplica aos módulos de biblioteca, suporte, mural e Radar. O binding anterior permanece disponível para ambientes que ainda o utilizem.

Na mesma recuperação, a VPS recebeu uma chave S3 de aplicação do Backblaze restrita ao bucket `axecloud-galeria`. Os valores de produção ficam no `.env` da VPS. O par anterior era uma chave principal da API nativa e causava `Malformed Access Key Id` na rota de mídia. Foram verificados os oito arquivos do álbum afetado pela rota pública, além de gravação, leitura e remoção de um objeto temporário.

O console administrativo também usa `API_ORIGIN=vps`. O Worker de Prospecção usa `SUPABASE_URL=https://supabase.axecloud.com.br`; apontá-lo para o projeto Cloud antigo recusa as sessões emitidas pela VPS.

No bloco HTTPS do Supabase no Nginx, mantenha os buffers abaixo. O PostgREST devolve a consulta no cabeçalho e filtros com muitos IDs, como o Ranking administrativo, ultrapassam o buffer padrão:

```nginx
proxy_buffer_size 64k;
proxy_buffers 8 64k;
proxy_busy_buffers_size 128k;
```

As métricas locais são ativadas com `SUPABASE_METRICS_MODE=vps` no `.env`. `api/lib/vpsMetrics.ts` coleta os contadores do host e chama `admin_vps_database_metrics`, RPC executável apenas por `service_role`. O monitor hospedado continua disponível para outros ambientes.

As migrations de recuperação de 14/11 devem ser aplicadas no PostgreSQL da VPS, e não no projeto Cloud anteriormente vinculado ao CLI:

- `20261114150000_notification_read_receipts.sql`: leitura persistente dos avisos virtuais de suporte e comprovantes, isolada por usuário e casa.
- `20261114153000_vps_database_metrics.sql`: agregados administrativos do PostgreSQL.
- `20261114160000_fix_notice_update_ambiguity.sql`: corrige a variável `notice_id` que impedia atualizar/publicar comunicados existentes.
- `20261114160500_restore_private_library_storage_policies.sql`: restaura as políticas de Storage omitidas na migração, com leitura restrita à própria casa/destinatário e bloqueio de URLs reutilizáveis.
- `20261114161000_gallery_user_reactions.sql`: persiste o Axé por usuário e atualiza o contador em uma transação.

Após aplicar SQL pela conexão operacional, notifique o PostgREST para recarregar o schema. Valide notificações pelo botão real, incluindo recarregamento e novo login; valide arquivos pela leitura dos bytes, além do status da listagem. O relatório da auditoria está em `docs/auditoria-recuperacao-20261114.md`.
