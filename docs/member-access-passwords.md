# Acesso de membros sem CPF

No painel da zeladoria: **Corrente → membro → Senha e acesso**. A zeladoria define e confirma a senha, salva e pode copiar os dados para entregar ao membro. O documento antigo fica somente na compatibilidade interna, sem campo visível no cadastro ou no login. A senha segue a política existente: 8 a 128 caracteres, com maiúscula, minúscula, número e símbolo.

Quem já usa os seis primeiros dígitos do CPF continua entrando pelo mesmo caminho, inclusive por clientes antigos que enviam `cpfPrefix`. Não há migração de credenciais antigas, mudança de `SYSTEM_VERSION` ou encerramento de sessões. Definir outra senha substitui apenas a senha personalizada anterior; o acesso legado por CPF continua disponível.

As senhas personalizadas usam scrypt com salt individual, em tabela privada com RLS e acesso exclusivo do servidor. Não são retornadas em consultas de cadastro, registradas no histórico de WhatsApp nem recuperáveis depois de fechar o formulário. Ao salvar a senha, o servidor envia o template de acesso com login e senha ao WhatsApp cadastrado. A senha trafega apenas no pedido autenticado e na chamada ao provedor, com verificação do hash atual antes do envio; o histórico e o rastreamento ocultam as credenciais. Se o envio falhar, a interface informa que a senha foi salva e permite tentar novamente ou copiar os dados. A recuperação é feita definindo outra senha nesse mesmo formulário.

## Entrada pelo link enviado pela zeladoria

Em **três pontos → Enviar acesso pelo WhatsApp**, o membro recebe um link temporário de uso único. Ao abrir o link, um modal obrigatório pede nova senha e confirmação, sem pedir a senha antiga. A página não verifica nem consome o link ao carregar, para preservar prévias do WhatsApp. A API `/api/v1/filho/access-link/complete` valida a senha antes de verificar o link com o Auth. Somente depois da gravação da senha ela devolve a sessão para abrir o portal. Esc e clique fora não fecham o modal.

`20261208020000_member_access_link_password.sql` grava a senha com hash e desativa o acesso legado de seis dígitos apenas para esse membro, na mesma transação. O alvo vem exclusivamente do usuário verificado pelo link; IDs enviados pelo cliente são ignorados. Casas bloqueadas/excluídas, membros inativos, vínculos ambíguos e identidades de zelador/admin são recusados. A função é exclusiva do `service_role`. O envio do link preserva a senha até o membro concluir esse formulário. Abrir ou salvar o formulário não dispara nova mensagem de WhatsApp.

Se a senha ou confirmação forem inválidas, o link não é consumido. Links expirados ou reutilizados não alteram senhas nem retornam sessão. Se a gravação falhar depois da verificação, a sessão temporária é descartada e é necessário um novo link. Se a senha foi salva, mas o navegador não conseguiu abrir a sessão, a tela orienta entrar normalmente com a nova senha. O fluxo gera `auth.login_success` e `filho.password.set_via_link`, sem registrar link, senha ou tokens.


## Publicação

Aplicar apenas `20261117190000_member_access_passwords.sql` antes de publicar a API e as interfaces. Publicar API, login e painel da zeladoria na mesma entrega. Não aplicar migrations pendentes de outros trabalhos nesta entrega. O checkout já continha diversas alterações anteriores a este trabalho; a publicação precisa preservar esse limite.

## Validação

- `tests/memberAccessPassword.test.ts`: hash, senha incorreta, CPF legado, e-mail, telefone, matrícula, ambiguidade entre casas e mensagens.
- `tests/memberPasswordRoutes.test.ts`: autenticação, isolamento entre casas, membros comuns, gestores e permissões de leitura.
- `tests/loginRemember.test.ts` e `tests/pilotMemberLoginDefault.test.ts`: preferências, sessão e navegação existentes.
- `tests/memberAccessPassword.validation.sql`: criação da estrutura e consulta no schema real dentro de transação encerrada com rollback.

O banco remoto foi usado somente para validação com rollback. A migration e a entrega de produção permanecem pendentes até a publicação isolada.
