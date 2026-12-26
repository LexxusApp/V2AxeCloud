# Aniversariantes da casa

A terceira posição dos indicadores da gestão mostra os aniversariantes do mês, entre Mensalidades e WhatsApp. O card grande de Próxima gira continua disponível. O portal do membro usa a mesma consulta, com lista completa, navegação por mês, ampliação da foto e parabéns pelo chat com rascunho confirmável.

## Dados e acesso

- Migration: `20261129140000_member_birthdays.sql`. Acrescenta `display_birthday` e `receive_birthday_greetings`, booleanos inicialmente ativos, e o registro privado `birthday_deliveries`.
- `GET /api/v1/birthdays?tenantId=UUID&month=YYYY-MM`: apenas membros ativos e visíveis da casa autenticada. DTO sem ano de nascimento, telefone, CPF ou prontuário.
- `PATCH /api/v1/filho/profile`: preferências próprias, com booleanos estritos. Gestão mantém o cadastro pelo serviço `/api/children`.
- `GET /api/v1/birthdays/inbox`: avisos pessoais do usuário autenticado. Resumos reavaliam a visibilidade dos aniversariantes ao serem consultados.
- Histórico e recuperação: `/api/v1/birthdays/deliveries` e `POST /:id/retry`, restritos à gestão. A recuperação não repete eventos concluídos, ambíguos ou de dias anteriores.

## Processamento

O job autenticado `birthdays` é agendado pelo dispatcher existente a cada cinco minutos, das 09h às 20h (limite exclusivo), em `America/Sao_Paulo`. O processamento consulta casas e membros ativos e revalida preferências antes dos envios. `notifAniversarios` e `enviosAtivos` controlam os avisos automáticos em todos os canais. A visibilidade é independente do recebimento pessoal. Em ano comum, aniversários de 29/02 são celebrados em 28/02, conservando 29/02 na apresentação.

Cada evento possui uma chave única por casa, data, destinatário, canal e tipo. Claims são atômicos, exclusivos do serviço e concluídos com token. Push é controlado por dispositivo. Erros comprovados podem ser repetidos no próprio dia; envios externos sem confirmação não são repetidos cegamente. A confirmação existente no rastreamento do WhatsApp reconcilia eventos ambíguos sem reenviar mensagens.

Templates dedicados: `axecloud_aniversario_membro_v1` e `axecloud_aniversarios_zelador_v1`, categoria Marketing. O script `scripts/meta-whatsapp-birthday-templates.mjs --preview` mostra as definições; sem argumento consulta o estado; `--submit` cria apenas modelos ausentes e nunca envia mensagens a membros.

## Validação e publicação

- Testes: `tests/birthdays.test.ts`, `tests/birthdayRoutes.test.ts` e regressões do agendamento, preferências, acesso pessoal e feed de notificações.
- Os dois builds piloto usam `node scripts/build-pilot-interface.mjs`.
- A prévia local e os testes visuais estão em `artifacts/birthday-preview`, com dados fictícios. Nenhum parabéns de teste foi enviado a membros reais.
- O contrato SQL foi executado em transação com rollback: permissões, claim exclusivo, token de conclusão, deduplicação, expiração ambígua e bloqueio de dias anteriores.
- A publicação precisa aplicar somente esta migration na base efetivamente utilizada pela API, antes do novo backend/painéis. A VPS usa `supabase.axecloud.com.br`; o projeto CLI vinculado apresenta um histórico distinto. Não executar um `db push` global para corrigir essa divergência.
- Nesta entrega foram preservadas as alterações anteriores do checkout e da VPS. O deploy padrão aborta com a VPS modificada. A checagem geral também encontra um erro anterior em `api/lib/diretorioPublicRoutes.ts:239` (`data` não definido), fora desta funcionalidade. Esses pontos precisam ser reconciliados antes da publicação normal, sem resetar a árvore ou incluir alterações alheias ao trabalho.
- Não há alteração em `SYSTEM_VERSION` nem necessidade de logout dos usuários.
