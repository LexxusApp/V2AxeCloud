# Capacidade das sessões de estudos em 29/12/2026

A sala segue restrita ao piloto. Os ensaios com 50 câmeras e 50 microfones simultâneos reprovaram na infraestrutura atual.

## O que ocorreu

| Ensaio | Perda de áudio RTP | Perda de vídeo RTP | Descartes na fila de saída da VPS |
| --- | ---: | ---: | ---: |
| 14/12, UDP direto, 10 min | 2,020% | 1,760% | 708.907 |
| 14/12, TURN/TLS obrigatório, 10 min | 1,003% | 0,560% | 0 |
| 29/12, tentativa direta com teto de 550 kb/s na câmera | Medição interrompida | Medição interrompida | 10.901.054 |

Os dois ensaios usaram 50 navegadores em 20 máquinas externas, cada um publicando áudio e câmera. A grade assinava seis vídeos remotos e mantinha o áudio dos demais participantes. A câmera sintética tinha 540p e o cenário trocava as páginas dos navegadores de forma sincronizada a cada minuto. A voz de teste era reproduzida em loop. A VPS executava a mesma imagem `axecloud/livekit:v1.13.11-bounded6` nos dois ensaios.

No teste de 14/12, todos os descartes da etapa UDP foram registrados nas janelas próximas às trocas simultâneas. As duas etapas tiveram mediana de 20 fps e zero reconexões. Via TURN/TLS, o áudio ainda perdeu 340.941 pacotes RTP observados nos navegadores.

Em 29/12, a fila `fq` chegou a 20 mil pacotes e permaneceu perto do limite por vários minutos. O Linux registrou 10,99 milhões de erros de envio UDP na mesma janela. Os contadores de descarte e de erro podem apontar para os mesmos pacotes. O p95 da CPU da VPS foi aproximadamente 77% e havia mais de 18 GiB de memória disponível. A API devolveu HTTP 200 nas amostras, com p95 de aproximadamente 160 ms. A saída observada atingiu 132,8 Mb/s de pico, comparada a 373,5 Mb/s no teste direto de 14/12.

A sobrecarga motivou o cancelamento depois de aproximadamente seis minutos. A etapa de TURN/TLS do segundo ensaio ficou sem medição e o ensaio direto permitia fallback. Após remover as salas técnicas, a fila de saída esvaziou. As 20 credenciais temporárias do teste foram removidas.

A concentração de descartes localiza a falha na saída de mídia da VPS. A origem da capacidade de envio inferior em 29/12 ainda exige um teste comparativo da interface virtual e da rede externa. A vazão observada durante a falha pode cair como efeito da própria perda e da adaptação dos clientes.

Com as salas encerradas e a API saudável, dois uploads HTTPS de 25 MB da VPS para o mesmo destino mediram 187,4 Mb/s e 23,0 Mb/s. Isso registra variação fora da chamada, em um teste curto que usa TCP. A medição não identifica a origem da variação e não estima a capacidade sustentada de WebRTC. [Destino do teste de conexão](https://github.com/cloudflare/speedtest)

- [Ensaio completo de 14/12](https://github.com/LexxusApp/V2AxeCloud/actions/runs/49279928808)
- [Ensaio interrompido de 29/12](https://github.com/LexxusApp/V2AxeCloud/actions/runs/52607963942)

## Correção na interface

O cliente usava a assinatura automática do LiveKit ao entrar na chamada. A tela cancelava os vídeos fora da página depois que as publicações apareciam. Agora o cliente entra com assinatura explícita. Ele solicita os microfones, o áudio das apresentações e os vídeos visíveis. Na troca de página, encerra as assinaturas da página anterior antes de abrir as novas.

O teste com 50 publicações simuladas verificou que são solicitados os 49 microfones remotos, apenas as câmeras da página ativa e o áudio e vídeo da apresentação. Passaram também 72 cenários de layout, 27 testes do módulo e uma chamada WebRTC de dois navegadores usando o componente real, com RTP de áudio recebido e quadros de vídeo decodificados nos dois sentidos.

A correção foi publicada nos painéis do zelador e do membro na versão `pilot-my96b3er-d8a8ee94`. A versão dos dois painéis e a saúde da API foram verificadas no domínio público. O teste de 550 kb/s ocorreu apenas nos navegadores do ensaio.

## Homologação para os zeladores

A próxima comparação deve usar mídia isolada da VPS do aplicativo, mantendo nela a página, a autorização e o vínculo entre zeladores e membros. Como referência de tamanho, 300 saídas de câmera a 800 kb/s e 2.450 saídas de áudio a 48 kb/s somam aproximadamente 358 Mb/s de mídia nos tetos nominais, antes dos cabeçalhos, retransmissões e picos.

A liberação depende de uma sala de 50 pessoas com todos os dispositivos ativos, conexão direta e TURN/TLS, testes em redes móveis e fixas do público e uma sessão longa com troca de páginas, entradas e saídas e compartilhamento de tela. A validação deve medir perda RTP por pessoa, ocultação de perdas de áudio, congelamentos, reconexões e descartes da interface. A confirmação de capacidade de uma sala precede a homologação de várias salas simultâneas.
