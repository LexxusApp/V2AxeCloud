# Auditoria da recuperação após migração para VPS — 14/11/2026

Resultado final: **44 páginas verificadas e 125 verificações distintas aprovadas**, incluindo carregamento, operações de gravação, persistência e controle de acesso. Os testes usaram quatro contas temporárias isoladas, com dados sintéticos. As contas, registros e arquivos temporários foram removidos ao terminar.

## Páginas verificadas em produção

| Área | Quantidade | Páginas |
|---|---:|---|
| Gestão | 19 | Início, Corrente, Obrigações, Calendário, Frequência, Mural, Chat, Visão financeira, Mensalidades, Cantina, Configurações Pix, Galeria, Almoxarifado, Biblioteca, Loja, Radar, Assinatura, Configurações e Suporte |
| Admin | 15 | Visão geral, Terreiros, Falhas de Uso, Pagamentos, Mensalidades, Eventos, Notificações, Caixa WA, Prospecção IA, Reivindicações, Visitantes, Ranking, Armazenamento, Infra Supabase e Conta demo |
| Membro | 10 | Início, Agenda, Obrigações, Financeiro, Biblioteca, Mural, Galeria, Loja, Chat e Meu perfil |

As páginas foram abertas em navegador autenticado, observando respostas das APIs e erros de JavaScript. A versão publicada do menu administrativo não contém uma página Suporte; os fluxos administrativos de suporte foram verificados pela API.

## Operações exercitadas

| Módulo | Verificação |
|---|---|
| Sessão e permissões | Login de gestor, administrador e membro; vínculo do membro; recusa de ações administrativas para gestor comum; isolamento entre casas |
| Notificações | Botão individual e botão de leitura em lote; persistência após recarregar e novo login; avisos comuns, respostas do suporte e eventos de comprovantes; recusa de IDs inválidos e registros de outra conta/casa |
| Corrente | Cadastro, edição e notas privadas; persistência do vínculo de acesso ao portal |
| Financeiro | Inclusão, edição e exclusão de movimento manual; criação e edição de mensalidade, baixa e reabertura com preservação do vencimento |
| Comprovantes | Upload pelo membro, repetição sem duplicação, leitura autorizada, impedimento de autoaprovação, leitura da notificação e rejeição sem quitar a mensalidade |
| Agenda e obrigações | Criação e edição de gira; destaque; abertura e encerramento de preceito; presença, fechamento e reabertura; criação, conclusão e exclusão de obrigação |
| Cantina | Criar, editar e remover item; limites e bloqueio; venda avulsa paga; preservação do histórico |
| Loja | Cadastro e edição de produto; reserva, baixa de estoque, cancelamento com reposição e arquivamento preservando pedidos |
| Galeria | Álbum; upload de PNG real; leitura dos bytes; legenda, Axé e capa; exclusão de mídia e álbum |
| Biblioteca | Upload de PDF, leitura protegida, nova revisão e exclusão; destinatário individual autorizado; recusa de outra casa e de geração de URL reutilizável |
| Almoxarifado | Cadastro com saldo inicial, edição, saída e arquivamento preservando movimentos |
| Mural | Rascunho, publicação para membro sintético, edição de revisão e remoção |
| Chat | Grupo sintético, mensagem interna, marcar como lida/não lida e arquivar |
| Radar | Salvar e reler rascunho não publicado |
| Configurações | Dados da casa; Pix desativado; preferências de WhatsApp sem disparo |
| Suporte | Abertura, resposta administrativa, leitura, fechamento e reabertura com controle de versão |
| Admin | Bloquear e desbloquear conta sintética; leitura de Prospecção, Ranking e métricas reais da VPS; restrição de privilégios |
| Arquivos migrados | Amostras lidas com sucesso em cinco buckets do Supabase; oito imagens do álbum original afetado lidas pela rota pública do aplicativo |

## Falhas corrigidas

1. Rotas e Workers ainda encaminhavam sessões novas para a infraestrutura anterior. O aplicativo, piloto e admin passaram a usar a origem da VPS; a Prospecção passou a autenticar no Supabase atual.
2. A ação de ler notificações não estava registrada na interface publicada. Foram conectados os botões e implementada persistência das leituras virtuais de suporte/comprovantes.
3. O Ranking ultrapassava o buffer de cabeçalhos do Nginx ao consultar muitos IDs. Os buffers do proxy do Supabase foram ajustados.
4. O monitor administrativo esperava o serviço de métricas do Supabase Cloud. Foi adicionada coleta do host e do PostgreSQL da VPS, com RPC restrita ao servidor.
5. As políticas do Storage privado da Biblioteca não foram transportadas na migração. Foram restauradas com isolamento por casa/destinatário.
6. Uma variável SQL `notice_id` conflitava com uma coluna e impedia atualizar/publicar comunicados existentes. A função foi corrigida.
7. O Axé da Galeria incrementava apenas um contador e não persistia a escolha do usuário. Foi adicionado registro por usuário e atualização transacional do contador.
8. A mídia da Galeria usava uma chave nativa do Backblaze incompatível com a API S3. A VPS recebeu uma chave de aplicação restrita ao bucket.
9. O cliente mantinha sessões emitidas pelo projeto antigo e consultava colunas inexistentes no histórico do WhatsApp. Ambos os fluxos foram corrigidos.

## Evidência e limites

O histórico local está em `artifacts/system-audit-20261114/results.json`. A contagem considera o resultado mais recente de cada verificação, após as correções e repetições. Erros iniciais de expectativa do roteiro — cache do vínculo e HTTP 202 de comprovante em análise — foram corrigidos e repetidos. Não há falhas pendentes entre os fluxos exercitados.

Doze testes automatizados direcionados de transporte e autorização da Biblioteca também passaram. A árvore local já continha alterações extensas de outros trabalhos; não foi feito deploy integral dessa árvore. As correções foram aplicadas pontualmente sobre a versão efetivamente publicada.

Esta auditoria cobre as páginas e operações descritas acima. Não simula todas as combinações de dados e permissões. Cobranças reais, pagamento externo, WhatsApp para clientes, publicação de uma casa fictícia no diretório e exclusão de contas reais não foram executados. O teste de comprovante utilizou uma imagem sintética e terminou em rejeição.
