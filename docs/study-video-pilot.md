# Sessões de estudos: piloto privado

Publicado em 22/11/2026 exclusivamente para a casa Teste, tenant `fad75b91-d2eb-4805-b5a3-c19e8a073bed`, cujo titular é `vendasmercadolivrev1@gmail.com`. O ID foi confirmado no PostgreSQL de produção. Não existe liberação por e-mail enviado pelo cliente nem exceção para administradores globais.

## Experiência

Nos painéis atuais, a entrada **Sessões de estudos** aparece somente para o titular e os membros da casa piloto. O titular abre uma sala com tema; membros ativos vinculados entram na sala existente. Todos entram sem câmera e sem microfone. A chamada oferece áudio, vídeo, chat temporário, apresentação de tela quando suportada pelo navegador, silenciamento de microfone pelo titular e encerramento para todos.

Há uma sala por vez e teto técnico de 50 participantes, ainda sem teste de carga nesse teto. Câmeras são paginadas em grupos de seis; o cliente deixa de assinar vídeos fora da página e mantém o áudio dos participantes. Qualidade adaptativa, simulcast e dynacast reduzem o tráfego. Não há gravação, agendamento ou histórico persistente de salas e mensagens nesta versão. Salas sem primeira entrada expiram após 15 minutos e salas vazias após a saída expiram em dois minutos.

## API e autorização

- `GET /api/study-video/access?tenantId=…`: valida o usuário e devolve a sala atual, capacidade e permissão de gestão.
- `POST /api/study-video/rooms`: titular abre a sala com `tenantId` e `title` de até 100 caracteres.
- `POST /api/study-video/join`: titular ou membro ativo recebe token para `tenantId` e `roomId` existentes.
- `POST /api/study-video/end`: titular encerra `roomId`.
- `POST /api/study-video/mute`: titular silencia o microfone de `participantId` na sala.

Todas as rotas exigem Bearer validado pelo Supabase e respostas sem cache. A autorização reconsulta vínculos, status do membro e bloqueio/exclusão do titular. Tokens de entrada duram dois minutos, fixam a identidade autenticada e a sala e não concedem administração do LiveKit. O servidor não cria salas automaticamente quando recebe tokens. O cliente desconecta ao receber 401/403 nas consultas periódicas. Postagens são limitadas a 30 por minuto por usuário. A criação, entrada e encerramento são serializados no processo da API; **este piloto pressupõe o único worker de API existente**. Antes de usar múltiplos workers, implementar coordenação distribuída do ciclo de vida das salas.

## Infraestrutura existente

- LiveKit `v1.13.11` e coturn `4.19.2-r0` em `/opt/axecloud-video/compose.yaml`, na VPS atual. LiveKit limitado a 3 vCPUs/3 GiB; coturn a 0,5 vCPU/256 MiB.
- `video.axecloud.com.br`: sinalização HTTPS/WebSocket pelo Nginx, somente `/rtc` público. API administrativa do LiveKit em `127.0.0.1:7880`, bloqueada externamente pelo firewall.
- ICE UDP 7882, ICE TCP 7881, TURN UDP 3478, TURN TLS 5349 e relay UDP 50000–50100. TURN TLS usa credenciais temporárias, permite como peer somente o IP da VPS e usa o certificado wildcard existente. Redes que permitem apenas TCP 443 podem precisar de uma futura entrada TURN TLS em 443.
- DNS de vídeo e TURN direto, sem o proxy HTTP do Cloudflare. O restante do site mantém seu roteamento.
- Segredos apenas em `/opt/axecloud-video/credentials.json`, configurações privadas com modo 600 e `.env` de produção. Nunca copiar esses arquivos para o Git.
- Hook de renovação do certificado: `/etc/letsencrypt/renewal-hooks/deploy/axecloud-study-turn.sh` reinicia o TURN após renovação.

Variáveis de servidor: `STUDY_VIDEO_ENABLED=true`, `LIVEKIT_URL=wss://video.axecloud.com.br`, `LIVEKIT_INTERNAL_URL=http://127.0.0.1:7880`, `LIVEKIT_API_KEY` e `LIVEKIT_API_SECRET`. Sem configuração completa a API recusa a operação. O tenant piloto continua fixo na política do módulo, mesmo com a variável habilitada.

## Validação e operação

`npx tsx --test tests/studyVideo.test.ts` cobre autenticação, isolamento, privilégios, concorrência de criação, limites, emissão de JWT e encerramento. TypeScript: `npx tsc -p tsconfig.release.json`. Build: `node scripts/build-pilot-interface.mjs`.

Resultado final: 33 testes automatizados passaram, assim como `npm run lint:release` e o build dos dois painéis. O fluxo publicado foi validado no computador e em viewport de celular: criação, entrada sem dispositivos ligados, vídeo, apresentação de tela sintética, chat, silenciamento pelo titular e encerramento para todos, sem erros de JavaScript. Foram confirmados áudio, vídeo e dados entre três navegadores, inclusive recepção com TURN obrigatório, usando mídia sintética. Os testes de integração também validam titular, membro temporário, usuário externo e perda de acesso ao inativar o vínculo. As duas contas, o vínculo e as salas temporárias foram removidos ao finalizar. A sessão técnica do titular foi revogada com escopo local, preservando outras sessões.

A publicação usa a base efetiva de produção, backups e comparação de hash, porque o repositório local e o da VPS já continham alterações pendentes de outros trabalhos. Os assets anteriores foram preservados e os documentos substituídos somente depois de copiar os novos assets. Não foi incrementado `SYSTEM_VERSION` nem solicitado logout coletivo.

Monitorar `docker stats axecloud-study-video axecloud-study-turn`, latência da API, CPU/CPU steal, memória, banda de saída, perda de pacotes e reconexões. Validar grupos e simultaneidade reais antes de expandir o piloto ou prometer 50 participantes com câmeras.

Para desabilitar, definir `STUDY_VIDEO_ENABLED=false` no `.env`, recarregar `axecloud-api` e encerrar as salas ativas/parar os dois containers para desconexão imediata. O botão pode permanecer visível somente na casa piloto, exibindo indisponibilidade. O backup anterior está em `/opt/axecloud-video/backup-20261122`; `/opt/axecloud-video/rollback.py` restaura os arquivos anteriores, seguido de `pm2 reload axecloud-api --update-env`. Assets novos podem permanecer, pois os documentos antigos referenciam seus próprios hashes.

## Ajuste de navegação e espera em 22/11/2026

A casa piloto agora usa o grupo recolhível **Biblioteca de estudos**, com **Materiais de estudos** (`#library`) e **Sessões de estudos** (`#study-video`), nos painéis do titular e do membro. O grupo inicia recolhido para economizar espaço; outros terreiros preservam a navegação anterior.

As chamadas da tela têm prazo total de 20 segundos, incluindo a obtenção/renovação do token e a leitura da resposta. Em falha ou demora, a tela exibe orientação e libera nova tentativa, sem repetir automaticamente uma criação de sala. O campo de tema explica quando a abertura está desabilitada. Requisições cancelam ao sair da página, e o serviço administrativo do LiveKit usa timeout de cinco segundos por chamada. O feedback dessas ações fica no próprio módulo.

Foram aprovados 38 testes dos módulos e interfaces, incluindo autenticação travada, transporte travado, renovação do token, ausência de repetição de criação, cancelamento e agrupamento da Biblioteca.

A versão publicada passou no teste visual a 1920×960: o menu recolhido ficou com altura e conteúdo de 653 px após carregar o uso da galeria, sem rolagem. Uma criação com transporte travado de propósito expirou em 20 segundos, apresentou erro e liberou nova tentativa sem reenvio automático. A tentativa seguinte criou a sala; titular e membro entraram e encerraram a chamada. O submenu também foi validado no portal do membro a 390×844, sem erros de JavaScript. O usuário e o vínculo temporários foram removidos, e somente a sessão técnica do titular foi revogada.

## Alertas de testes de permissão

Os testes negativos publicados em 22/11 às 17h47 geraram duas recusas 403 esperadas (`POST /api/study-video/rooms` por membro e `GET /api/study-video/access` por conta externa). O monitor classificou essas respostas como falhas e enviou avisos automáticos às 17h50. Foi adicionado um filtro restrito às duas mensagens de recusa e às operações correspondentes, cobrindo API e telemetria do cliente; falhas 5xx, mensagens inesperadas e outras rotas continuam monitoradas. Os dois registros específicos dos testes foram resolvidos com justificativa, preservando o histórico. Quinze testes de monitoramento e autorização passaram antes da publicação.

## Atalho no cabeçalho do membro

O portal do membro da casa piloto exibe uma câmera ao lado da busca. O atalho abre `#study-video`, mantendo a entrada na chamada como ação explícita. Quando a API confirma uma sala aberta, a câmera fica vermelha, com ponto de estado e pulso de opacidade de 1,8 s. Com movimento reduzido, permanece vermelha sem animação. Rótulo acessível e anúncio de estado descrevem abertura/encerramento.

O monitor consulta o endpoint autenticado existente a cada 15 s enquanto a página estiver visível, sem consultas sobrepostas; retoma ao voltar à aba ou à conexão e cancela ao desmontar. Falha de consulta remove a indicação de sessão confirmada, sem gerar aviso global. Outros tenants não exibem o atalho nem iniciam essas consultas.

Foram aprovados 21 testes de status, cliente e portal do membro, além de TypeScript e build. No navegador foram exercitados estados aberta/fechada, navegação, movimento reduzido, falha de consulta e cabeçalho em 390/320 px; sem erros de JavaScript. Uma verificação adicional confirmou a correspondência com a API real. A validação visual usou respostas simuladas para alternar o estado, sem criar ou encerrar salas existentes. A conta/vínculo temporários e a sessão técnica do titular foram removidos. A publicação alterou somente os assets do portal do membro, sem recarregar a API.

## Participação de membros com delegação de gestão

A política geral desconhecia os endpoints de vídeo e bloqueava membros que também tinham uma linha em `piloto_coadministradores`, mesmo no seu espaço pessoal. `GET /api/study-video/access` e `POST /api/study-video/join`, incluindo barra final compatível com Express, agora são operações pessoais. A verificação compartilhada continua confirmando casa e vínculo ativo, e a API de vídeo continua impondo o tenant piloto e a identidade do participante. `rooms`, `end` e `mute` permanecem exclusivos do titular; permissões de Biblioteca ou outras áreas não concedem gestão da sala. Métodos diferentes e rotas desconhecidas continuam bloqueados.

Foram aprovados 38 testes de delegação, resolução de casas, vídeo e monitoramento. Os novos testes usam o middleware real antes das rotas de vídeo para detectar a interação que faltava na cobertura anterior: delegação ativa e revogada, membro inativo, outra casa, privilégios de anfitrião e métodos exatos. Na publicação, uma conta temporária com as mesmas permissões de gestão do membro afetado confirmou API 200, ausência de privilégios de anfitrião, recusa de criação e abertura da página no computador e celular. Sem sala aberta, a rota de entrada retornou a ausência de sessão esperada em vez do bloqueio de delegação. Não foram criadas ou encerradas salas e nenhuma permissão de conta real foi modificada. A conta, vínculo e delegação temporários foram removidos após a validação.

## Layout da chamada em 29/11/2026

O quadro individual mantinha `aspect-ratio` e altura mínima, causando crescimento além da janela e empurrando a barra de controles para fora da tela em monitores de computador. A chamada agora tem altura limitada ao viewport dinâmico (`100dvh`), reserva o espaço natural do cabeçalho e das ferramentas e distribui o restante em linhas/colunas que podem encolher. A grade considera até seis participantes visíveis; o compartilhamento recebe a área principal, e as câmeras uma faixa menor. O vídeo usa `object-fit:contain`, preservando o enquadramento. Chat e participantes rolam internamente, sem aumentar a altura da chamada. A barra mantém quebra de linhas e espaço para a área segura do celular; em janelas excepcionalmente pequenas, a própria barra pode rolar.

`node scripts/test-study-video-layout.mjs` executa 72 cenários com o componente real, serviços de mídia simulados e nove resoluções de 320×568 a 2560×1360, incluindo uma pessoa, grupos, paginação, apresentação, desbloqueio de áudio e painéis. Verifica os limites dos quadros, do chat e a posição/clicabilidade de cada ferramenta, sem rolagem externa da chamada. Também foi validada uma sala WebRTC real com câmera e tela sintéticas em 12 combinações de janela, além de chat e saída. A sala técnica foi removida sem alterar sessões reais. Os dois painéis foram compilados sobre a versão efetiva de produção e publicados com assets anteriores preservados, backup em `/opt/axecloud-video/backup-layout-20261129` e sem reiniciar a API.

Na checagem geral local, `tsc -p tsconfig.release.json` apontou `api/lib/diretorioPublicRoutes.ts(239,12): TS2304 Cannot find name data`, fora dos arquivos alterados nesta correção. Esse código de outro trabalho não foi modificado nem publicado pelo ajuste de layout. Os builds dos dois painéis e os testes de layout/chamada descritos acima passaram.
