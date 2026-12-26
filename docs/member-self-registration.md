# Autocadastro de membros

Disponível para todos os terreiros desde a autorização de liberação geral em 07/12/2026. O convite é obtido pelo titular autenticado ou por um gestor com permissão ativa de gerenciar membros da própria casa; bloqueio, exclusão ou revogação da delegação impedem seu uso.

Em Membros, o responsável autorizado abre **Convidar membro** para copiar um link persistente ou apresentar seu QR Code. A página pública mostra o nome da casa e pede nome, WhatsApp, senha e confirmação. O membro escolhe receber um código pelo WhatsApp ou por SMS (SMS disponível para celulares brasileiros) e, após informar o código correto, sua ficha ativa e a senha são salvas na mesma transação. Em seguida a página usa o login de membro existente e abre a área do membro. Não há aprovação da secretaria.

O convite aleatório é resolvido no servidor. O corpo da requisição não pode definir casa, vínculo de usuário, status, cargo nem permissões. Cada OTP depende do convite, número e desafio; vale por dez minutos, admite cinco tentativas, tem uso único e só funciona após envio confirmado pelo provedor. Reenvios invalidam os desafios anteriores. Limites por número e IP persistem no banco. Somente hashes dos códigos e senhas são armazenados; conteúdo sensível não entra no rastreamento do WhatsApp.

Telefone já cadastrado na mesma casa retorna orientação de login/contato com a secretaria. Não substitui senha, vínculo nem status de uma ficha existente. A criação concorrente pelo autocadastro é serializada por número. Dados complementares e litúrgicos ficam para edição posterior.

Um comprovante privado registra o número confirmado e a data da confirmação, independentemente da limpeza dos desafios temporários. Alterar depois o telefone da ficha não confirma automaticamente o novo número.

Desde 10/12/2026, o cadastro manual foi substituído pelo convite de autocadastro. A API antiga de criação retorna `410 MEMBER_SELF_REGISTRATION_REQUIRED`, e uma política restritiva impede inserts diretos por clientes anon/authenticated. Os cadastros, históricos, mensalidades e permissões existentes são preservados. A zeladoria pode editar os dados de uma ficha existente, inclusive quando o e-mail opcional está vazio.

A senha é definida pelo próprio membro. O painel oferece **Enviar link para definir nova senha** para recuperar o acesso de quem já está cadastrado; não exige um novo cadastro. A antiga rota de senha escolhida pela zeladoria retorna `410 MEMBER_PASSWORD_LINK_REQUIRED`. O autocadastro não dispara dados de acesso redundantes: o próprio membro já escolheu a senha. OTP, SMS alternativo e notificações no sino continuam no fluxo existente.

## Configuração

Aplicar `20261205200000_member_self_registration.sql` , `20261207150000_member_registration_general_rollout.sql` e `20261207220000_member_registration_sms.sql` no banco usado pela API. A API precisa de `WA_META_TEMPLATE_MEMBER_REGISTRATION` com nome de template de autenticação Meta aprovado (idioma resolvido pela configuração existente). Pode usar o mesmo template de autenticação já aprovado para outros OTPs. Não usar SMS como confirmação de WhatsApp.

Aplicar também `20261210160000_member_self_registration_only.sql` para impedir a criação direta pelos clientes antigos, e `20261208010000_member_creation_audit.sql`: cada cadastro gera `filho.created` em `access_logs`, exibido como `access.filho.created` nos Eventos do admin. O gatilho é adiado até o commit para identificar o autocadastro e seu canal de verificação. No cadastro direto, a origem é `member_registry`; não se presume um ator quando não há identidade autenticada no banco. A recuperação explícita de um evento antigo preserva a data de criação, identifica o histórico recuperado e não inventa autoria. Membro e evento são atômicos.

`MEMBER_REGISTRATION_OTP_SECRET` é opcional; na ausência, o serviço usa a chave privada do servidor Supabase. Não expor nem versionar essas chaves. Links, desafios e funções de escrita são acessíveis somente ao `service_role`.

A liberação geral é validada em `lib/memberSelfRegistration.ts`, nas rotas e nas funções SQL. O link pode ser desabilitado no banco (`enabled=false`); isso impede novos desafios e a conclusão dos já enviados, sem alterar sessões existentes.

Cada autocadastro concluído insere exatamente uma linha `membro_autocadastro` em `notificacoes` na mesma transação do membro e da senha. Erros de validação, duplicidade e reuso do código não geram avisos. O sino já acompanha essa tabela por Realtime e atualização periódica; o aviso aparece como **Novo membro na corrente**, informa o nome e abre Filhos de Santo. Leitura e isolamento usam os mesmos endpoints e políticas dos demais avisos. Se o aviso falhar, a transação inteira é revertida.

## Comunicado de liberação

`node --import tsx scripts/broadcast-member-registration-announcement.ts` simula o público. `--send` executa apenas o disparo explicitamente autorizado. Exige template aprovado, usa contatos dos titulares de casas com assinatura ativa e válida, agrupa telefones repetidos e registra uma chave única por campanha e número em `whatsapp_deliveries`. Nunca busca contatos no histórico de mensagens dos membros. Sem repetição automática em caso de timeout ou envio já solicitado. O relatório privado fica em `/var/backups/axecloud/announcements`.


## Validação

`node --import tsx --test tests/memberSelfRegistration.test.ts tests/memberPasswordRoutes.test.ts tests/memberAccessPassword.test.ts tests/memberInternationalPhone.test.ts tests/tenantDispatchPolicy.test.ts`

Os testes usam PostgreSQL PGlite para validar o SQL real, concorrência, limites, tentativas, isolamento e permissões; o envio ao WhatsApp é simulado. A confirmação de recebimento em um aparelho real faz parte do teste do titular.

## SMS como alternativa

O botão Receber código por SMS usa a integração Comtele existente. O código vale por dez minutos; a troca de canal respeita o intervalo de 60 segundos e os limites por telefone e IP compartilhados com WhatsApp. Um novo pedido invalida o código anterior. O canal é definido e guardado no desafio do servidor, nunca no pedido de conclusão. A confirmação SMS registra `channel=sms` e comprova acesso ao celular; não é uma confirmação de WhatsApp. Confirmações anteriores recebem `channel=whatsapp`, preservando o histórico verdadeiro. O identificador de solicitação do provedor SMS pode ser consultado na tabela privada de desafios, sem armazenar o código em texto.
