# Mensalidades Mercado Pago — piloto

Liberação estrita em `fad75b91-d2eb-4805-b5a3-c19e8a073bed` (vendasmercadolivrev1@gmail.com). A mesma restrição existe na interface, nas rotas, nas reservas e no schema. Não há comissão do Axecloud; o pagamento é criado com a credencial OAuth da conta conectada, sujeito às tarifas do Mercado Pago. Não altera a assinatura do SaaS nem a cantina.

## Configuração

1. Aplicação “Axecloud Mensalidades Piloto”, ID `6867564416647348`, Checkout Transparente / API de Payments. Esse endpoint é o documentado pelo MP para marketplace 1:1; revalidar a migração para Orders quando o provedor publicar o caminho equivalente.
2. Retorno OAuth exato: `https://axecloud.com.br/api/v1/mercadopago/oauth/callback`. Habilitar PKCE S256 e conferir permissões read, write e offline access.
3. Webhook de Pagamentos: `https://axecloud.com.br/api/webhooks/mercadopago/monthly`. Copiar o segredo de assinatura para a VPS, nunca para o bundle.
4. Na VPS, definir `MP_CLIENT_ID`, `MP_CLIENT_SECRET`, `MP_PUBLIC_KEY`, `MP_WEBHOOK_SECRET`, `MP_TOKEN_ENCRYPTION_KEY` (32 bytes aleatórios em base64), `MP_APP_ORIGIN=https://axecloud.com.br`. Somente depois dos testes definir `MP_MONTHLY_ENABLED=true`. Conservar a chave de criptografia em backup seguro.
5. Aplicar a migration `20261218193000_mercadopago_monthly_pilot.sql` no banco realmente usado pela API. As três tabelas são privadas, com RLS e sem acesso de anon/authenticated.
6. Publicar API e os bundles principal, piloto do zelador e piloto do membro. Validar a sintaxe na VPS antes de recarregar PM2.
7. O titular do piloto conecta sua conta em Financeiro → Configurações. Autorizações são protegidas por state de uso único, cookie seguro do navegador e PKCE. O servidor cifra os tokens por terreiro e os renova com bloqueio de concorrência.

## Garantias e operação

- O formulário de cartão usa Card Payment Brick; somente o token vai para o servidor. A autenticação 3DS opcional é apresentada pelo Status Screen Brick, quando o banco exigir. Pix exibe QR e copia e cola dentro do Axecloud. O banco ainda autoriza o Pix.
- Valor calculado no servidor; o valor exibido precisa coincidir. Uma reserva por mensalidade e uma chave de idempotência por tentativa impedem dois cliques de criarem pagamentos diferentes.
- Timeout conserva a tentativa. A consulta procura o pagamento pelo ID ou external_reference. Nunca libera automaticamente outra cobrança após resposta incerta.
- Webhook assinado serve de aviso. A baixa usa GET autenticado no Mercado Pago e valida recebedor, aplicação, moeda, valor e referência antes da RPC transacional.
- Pagamento para dívida já quitada, cancelada, alterada ou para outro membro fica em conciliação; não é baixado novamente. Estornos/contestações também exigem conciliação explícita, sem apagar histórico. O painel mostra a quantidade de pendências.
- Reconciliação ocorre por webhook e por consulta na tela (8 segundos enquanto aberta). Se o webhook ficar indisponível, reabrir a mensalidade consulta o provedor. Não há job bancário periódico nesta versão.
- Ao desligar `MP_MONTHLY_ENABLED`, novas cobranças e conexões ficam bloqueadas; consultas e webhooks continuam conciliando cobranças existentes. Não trocar a chave de criptografia nem a conta recebedora com pagamentos existentes.

## Validação

`node --import tsx --test tests/mercadoPagoMonthly.test.ts tests/mercadoPagoMonthlyRoutes.test.ts tests/efiMonthlyIntegrity.test.ts`

`node scripts/test-mercadopago-monthly-ui.mjs` valida a interface em 390px com provedor simulado.

Os testes usam PostgreSQL embarcado e dados sintéticos. Não efetuam pagamentos nem transferências reais. Antes de abrir para outros terreiros: teste ponta a ponta do OAuth do recebedor e de Pix/cartão com as contas de teste oficiais; confirme as notificações em produção com acompanhamento do titular.

Referências: https://www.mercadopago.com.br/developers/pt/docs/split-payments/split-1-1/integration-configuration/integrate-marketplace e https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/overview.
