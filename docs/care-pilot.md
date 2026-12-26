# Consulentes e atendimentos — piloto

O código habilita a área exclusivamente para o tenant `fad75b91-d2eb-4805-b5a3-c19e8a073bed` (casa Teste, titular `vendasmercadolivrev1@gmail.com`). A casa solicitante não está habilitada. Nome, e-mail enviado pelo navegador e administrador global não contornam a restrição.

## Fluxo entregue

A interface começa pela lista de consulentes e pela ficha individual. O histórico é a primeira seção; trabalhos e dados cadastrais ficam na própria ficha. Agenda é opcional, e os modelos de serviços, portal e configurações ficam em “Mais opções”.

“Registrar atendimento” permite registrar data, tipo, anotações internas e orientações sem serviço, agenda, horário público ou identidade de portal. Trabalho sugerido, valor e publicação das orientações aparecem em opções recolhidas. Valor positivo exige também autorização financeira e cria somente uma cobrança pendente. O pagamento é confirmado separadamente na ficha. O atendimento avulso é armazenado como realizado e não ocupa horários futuros nem aparece na fila de agendamentos. Uma anotação vinculada a um agendamento não cria outra cobrança e mantém sua conclusão no fluxo da agenda.

Orçamentos podem receber autorização presencial sem portal: a equipe confirma expressamente a autorização da versão apresentada e descreve como ela foi obtida. A transação guarda versão, consulente, autor, horário e método, reserva todos os materiais ou nenhum e cria a cobrança uma única vez. Aprovação não registra pagamento nem conclusão. As mesmas permissões de estoque, financeiro, histórico e isolamento do piloto continuam aplicadas.

- Pessoas, agenda única da casa, serviços publicáveis, prontuário e orientações compartilhadas.
- Portal `/consulente/<tenant>/atendimentos`, preservando o portal de pedidos de reza existente.
- Login por código WhatsApp: seis dígitos, dez minutos, cinco tentativas, reenvio após um minuto, limites persistentes por telefone e IP. Sessão de sete dias em cookie HttpOnly/Secure/SameSite e validação de origem nas mutações.
- Novo número pode criar cadastro após confirmar código e nome. Número já presente em cadastro interno exige vínculo conferido pelo titular; não há junção por nome ou telefone. Vincular outro número revoga os acessos anteriores da pessoa.
- Confirmação imediata de horários; cancelamento e remarcação pelo consulente até 24h antes. Trabalhos são agendados pela equipe após o aceite.
- Orçamentos versionados; aceite reserva todos os materiais ou falha integralmente. Conclusão confere consumo, libera sobras e movimenta o estoque. Correções preservam o histórico.
- Cobranças integrais e manuais, pendências fora do caixa, recebimentos e tratamento explícito de devolução ou crédito. O financeiro genérico não edita lançamentos deste domínio.
- Importação revisada dos registros anteriores, sem apagar a origem e sem associação automática de pessoas.

Permissões independentes: `care` (operação), `care_records` (prontuário), `finance` (cobranças). Cada uma mantém os níveis consultar/gerenciar; concessão não amplia os demais módulos. Somente o titular configura a habilitação e vincula WhatsApp.

## Banco e operação

A migration `20261129160000_care_pilot.sql` cria tabelas privadas com tenant fixado, RPCs exclusivas da API, auditoria sem conteúdo do prontuário e proteções para os caminhos antigos de estoque e financeiro. As transações serializam a agenda e usam o mesmo lock de estoque do almoxarifado. Repetições preservam o `requestId` e retornam o resultado original.

Configurar os horários antes de divulgar o portal: o padrão não oferece horários públicos. Serviços precisam ser publicados individualmente. A configuração da casa permite desabilitar novas operações e sessões, mantendo consulta administrativa e histórico.

O envio reutiliza a Meta Cloud existente, com `WA_META_TEMPLATE_CARE_CONSULENTE` opcional e fallback para o template de autenticação configurado. `CARE_OTP_HMAC_SECRET` pode ser definido no servidor; o código também aceita o segredo de servidor existente. Nenhum segredo vai para o navegador. Os códigos são redigidos dos logs de entrega, inclusive erros do provedor.

Não há gravação, vídeo, checkout bancário, pagamentos parciais, parcelamento ou lembretes automáticos neste incremento.

## Verificações

- `npm run test:care`: executa PostgreSQL real em memória (PGlite) e HTTP/Express conectado a ele, sem mocks das transações SQL.
- `npm run test:care:ui`: confere painel e portal com respostas controladas em navegador desktop e mobile. Não envia mensagens reais.
- Regressões existentes: `node --import tsx --test tests/delegatedAccess.test.ts tests/financeiroInvariants.test.ts`.
- Build do painel: `node scripts/build-pilot-interface.mjs`; build público pelo fluxo normal da aplicação.

Também foram exercitadas conexões concorrentes em um PostgreSQL isolado na VPS, usando clone apenas do schema: duas reservas do mesmo horário produziram um único agendamento; dois aceites disputando o último insumo produziram uma única aprovação e cobrança. Nenhum dado de produção foi copiado para esse banco.

`tests/careDatabase.validation.sql` é uma fixture para banco isolado e **não deve ser executada em produção**.

## Estado da publicação

Publicado na VPS de produção e habilitado somente na casa Teste, tenant `fad75b91-d2eb-4805-b5a3-c19e8a073bed`, titular `vendasmercadolivrev1@gmail.com`. A migration foi aplicada pelo Supabase CLI diretamente ao PostgreSQL utilizado pela API da VPS. O banco não possui tabela de histórico `supabase_migrations.schema_migrations`; o recibo da execução fica no diretório privado da publicação.

A publicação utilizou uma cópia isolada do código atual da VPS, integrando apenas os 35 arquivos do módulo e a correção do TypeScript. As alterações já existentes foram preservadas; os hashes anteriores foram conferidos antes da instalação. As funções de permissões foram estendidas a partir de suas definições instaladas, mantendo as regras das demais casas. O deploy padrão permanece protegido contra árvores Git com alterações pendentes.

Validações da versão publicada: TypeScript sem erros, verificação de arquitetura, 21 testes de domínio/API/permissões/diretório, 124 regressões financeiras, builds público e dos painéis. A migração transacional também foi validada com as definições reais das permissões. Em produção, o bootstrap do titular retornou 200, outro tenant 403, chamadas sem autenticação 401 e portal de outro tenant 404. A segurança financeira foi conferida novamente depois da publicação. O portal público real foi validado em 1440px e 390px, sem erro JavaScript ou rolagem horizontal; as capturas ficam em `artifacts/care-production`. Nenhum código WhatsApp real foi enviado pelos testes.

Backup e evidências na VPS: `/opt/axecloud-care-release-20261129`, com acesso privado. `backup/live` preserva os arquivos anteriores e os builds completos; `database-schema-before.sql` preserva o schema anterior; `release-files.json` registra os hashes; `live-smoke-enabled.json` registra a verificação após ativação. Desabilitar novas operações pela configuração da casa ou alterando somente `care_settings.enabled` desse tenant preserva os registros e a leitura administrativa. Não apagar tabelas para reverter a interface.

A liberação permanece exclusivamente na casa Teste. Habilitar a casa solicitante exige uma alteração posterior explícita da política e das constraints; alterar somente o menu ou e-mail não libera o módulo.
