# Relatórios e impressão

Os botões nas telas de Filhos, Financeiro e Obrigações geram PDFs autenticados para todos os terreiros, respeitando a casa vinculada à sessão, as permissões de cada módulo e o plano. A liberação geral foi autorizada em 01/12/2026 e não altera a restrição do módulo de consulentes. Não há habilitação por e-mail informado pelo navegador.

## Operação

- `REPORTS_ENABLED=true` habilita novas gerações no servidor para todas as casas autorizadas. O padrão é desabilitado. A variável anterior `REPORTS_PILOT_ENABLED` funciona como alternativa somente se `REPORTS_ENABLED` não estiver definida; `REPORTS_ENABLED=false` sempre prevalece. Alterações da variável exigem recarregar a API com o ambiente atualizado; desabilitar não altera os cadastros.
- `GET /api/v1/relatorios/capabilities?tenantId=...` consulta a disponibilidade e as seções autorizadas.
- `POST /api/v1/relatorios/:tipo` aceita `filhos`, `financeiro`, `ficha-filho` ou `ficha-obrigacao`, com tenant, identificador quando necessário, filtros e opções. Retorna o PDF; os dados são consultados pelo servidor.
- Cadastros exigem `members`, obrigações exigem `giras` e financeiro exige `finance`, sempre no nível de consulta ou gerenciamento. As regras de plano e a situação da assinatura continuam aplicadas. Planos vitalícios seguem as regras existentes.
- Anotações sigilosas exigem titularidade e seleção explícita. A opção começa desmarcada e é limpa ao preparar outro PDF. A ficha é marcada como reservada em todas as páginas quando essas anotações são incluídas.
- A prévia, o download e a abertura para impressão usam os mesmos bytes. A impressão é feita pelo visualizador do navegador. Quando essa integração não existir, o usuário pode abrir ou baixar o arquivo.

## Integridade e privacidade

Não há armazenamento permanente dos PDFs nem links públicos. URLs Blob da prévia são revogadas ao fechar ou substituir o documento. A auditoria registra autoria, tipo, identificadores, filtros e opções, sem conteúdo cadastral ou anotações. Nenhuma geração altera obrigações, lançamentos ou pagamentos.

O financeiro consulta todas as páginas e compara `financeiro_revisoes` antes da leitura e depois da renderização. Se houver mudança, responde `409 FINANCE_SNAPSHOT_CHANGED`, sem entregar um saldo parcial. Saldo inicial considera os lançamentos confirmados anteriores ao início; pendências são exibidas por vencimento em uma seção separada.

Anexos de obrigações permanecem no armazenamento e nas rotas atuais. O relatório apenas indica sua existência. Não incorpora os anexos nem imprime endereços temporários. Notas antigas em texto e registros estruturados são normalizados para leitura, sem inventar datas ou imprimir JSON bruto.

Os PDFs usam fontes Inter incorporadas, obtidas dos arquivos já existentes no projeto Android. A licença acompanha os arquivos em `api/assets/reports/OFL.txt`. A geração não busca imagens ou fontes em servidores externos.

O cabeçalho usa o tridente atual e a marca AxéCloud em verde e dourado. Identifica a casa pelo cadastro e acrescenta endereço, bairro, cidade/UF e contato do perfil da casa no Radar quando preenchidos, com localização e WhatsApp públicos do cadastro como alternativa. Não usa e-mail de login nem telefone privado da conta. A consulta do Radar é somente leitura, limitada ao vínculo `claimed_by_tenant_id` da casa autorizada. Ausência de dados não cria informações ou endereços fictícios. A assinatura discreta “AxéCloud Gestão de Terreiros” e a numeração aparecem em todas as páginas; fichas reservadas mantêm a indicação de acesso restrito.

O serviço limita a paginação a 100 mil registros e o PDF a 500 páginas. Se esse limite for excedido, orienta reduzir filtros ou período, sem gerar um documento incompleto. O endpoint também possui limite de frequência por IP.

## Verificação

```powershell
node --import tsx --test tests/reports.test.ts tests/delegatedAccess.test.ts tests/delegatedObligationPdfAccess.test.ts tests/financeiroInvariants.test.ts
node scripts/build-pilot-interface.mjs
node --import tsx scripts/test-reports-ui.mjs
npm run lint:release
```

Os testes de navegador usam registros de validação e PDFs reais do renderizador, sem acessar cadastros de outras casas. A publicação deve manter o isolamento entre casas, os controles de autorização e as alterações existentes na VPS. O teste de interface aceita `REPORT_UI_TENANT` para exercitar uma casa que nunca esteve no piloto.

A auditoria da emissão é obrigatória: se não puder ser registrada, o servidor não entrega o PDF e permite tentar novamente. Nenhum conteúdo sigiloso é enviado para essa auditoria.

