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

## Contraprova com tráfego fora da videoconferência

O iPerf3 gerou o mesmo perfil de tráfego primeiro entre dois processos na VPS e depois da VPS para um receptor externo. Cada etapa teve oito segundos. Ambos os testes mantiveram o LiveKit fora do caminho do tráfego. A comparação usou quatro fluxos com os mesmos tetos de taxa e os mesmos tamanhos de pacote.

| Carga sintética | Perda pela interface local | Perda até o receptor externo | Descartes na fila de saída da VPS no teste externo |
| --- | ---: | ---: | ---: |
| UDP a 160 Mb/s, pacotes com 1.200 bytes de carga útil | 0,00% | 21,29% | 26.630 |
| UDP a 160 Mb/s, pacotes com 200 bytes de carga útil | 4,47% | 47,37% | 383.512 |
| UDP a 160 Mb/s, pacotes de 200 bytes agrupados a cada 20 ms | 3,50% | 70,29% | 585.455 |
| Repetição de UDP a 160 Mb/s com 1.200 bytes | 0,00% | 2,89% | 2.089 |
| UDP a 320 Mb/s com 1.200 bytes | 1,75% | 21,18% | 58.622 |

Reduzir a carga útil de 1.200 a 200 bytes na mesma taxa multiplica por seis a quantidade de pacotes a processar. No teste com 200 bytes e cadência regular, o receptor externo perdeu cerca de 383 mil pacotes e registrou 1.536 erros no seu buffer de recepção. Na VPS, a fila de saída descartou 383.512 pacotes e a pilha UDP registrou o mesmo número de erros de envio. No teste local correspondente, a perda coincidiu com os erros no buffer de recepção do próprio processo de teste.

Entre 20:56 e 20:57 UTC, o contador de descartes por limite de fluxo da fila `fq` (`flows_plimit`) cresceu 1.056.308, o mesmo crescimento do contador total de descartes. A fila estava ajustada para 1.000 pacotes por fluxo e quatro fluxos do iPerf3 chegaram a acumular aproximadamente 4.000 pacotes. Isso explica o mecanismo de descarte neste ensaio e fornece uma janela de tempo para correlacionar com a telemetria do provedor.

A falha de escoamento apareceu na VPS com tráfego sintético, sem depender das câmeras, do painel ou do SFU. A repetição do primeiro cenário com perdas de 21,29% e 2,89% indica que a capacidade de saída também variou durante a própria medição. A comparação TCP recebeu 320,30 Mb/s em loopback e 20,18 Mb/s no receptor externo. São amostras de carga curta, adequadas para localizar os descartes.

O adaptador virtual `eth0` apresenta apenas uma fila combinada de transmissão e recepção. Para investigar por que a fila de software da VPS demora a esvaziar, é necessário correlacionar essas janelas com os contadores da interface virtual no host, incluindo limites de pacotes por segundo, congestionamento e disponibilidade de filas virtio. O acesso atual à VPS disponibiliza os contadores do sistema convidado.

O teste manteve a API respondendo HTTP 200 nas amostras. Ao final, os serviços temporários, as permissões de firewall e a credencial do teste foram retirados. A configuração de mídia do piloto foi preservada.

[Execução da comparação externa](https://github.com/LexxusApp/V2AxeCloud/actions/runs/52611993969)

## Reteste de 50 participantes com ajustes de mídia

Para o novo ensaio, o LiveKit foi ajustado temporariamente de 15 para 6 Mb/s de ritmo máximo de envio por participante, e o Opus passou a solicitar pacotes de 60 ms em vez de 40 ms. Os navegadores do teste publicaram voz a até 32 kb/s e câmera VP8 de 540p a até 500 kb/s, com simulcast. Em ambas as etapas, 50 navegadores publicaram câmera e microfone, com seis câmeras remotas visíveis por tela e assinatura do áudio dos demais participantes.

No UDP direto, os 50 navegadores confirmaram Opus de 60 ms e o transporte direto por UDP. Por volta de 70 segundos, os 50 registraram perda de áudio. A etapa foi interrompida com aproximadamente 85 segundos de medição, 1.620.906 descartes na fila de saída, pico de 20 mil pacotes enfileirados e latência p95 de cerca de 190 ms na API. O teste de 50 publicações simultâneas reprovou o critério de perda zero na conexão direta. [Ensaio direto](https://github.com/LexxusApp/V2AxeCloud/actions/runs/52614123571)

Depois, a etapa de TURN/TLS foi executada separadamente com a mesma configuração candidata. Os 50 navegadores concluíram dez minutos, mas apresentaram perda RTP observada de 74,10% de áudio e 55,46% de vídeo. A mediana de FPS recebido foi zero. Durante a janela, a fila da interface registrou zero descartes, enquanto os logs do pacer contabilizaram aproximadamente 5,26 milhões de descartes internos desde a entrada dos participantes, incluindo o aquecimento. A validação de transporte e de qualidade reprovou. Os ajustes de ritmo e duração de pacote Opus foram revertidos e a API foi verificada. [Ensaio TURN/TLS](https://github.com/LexxusApp/V2AxeCloud/actions/runs/52614846394)

Um terceiro ensaio testou a distribuição de recepção por software (RPS) em seis dos oito núcleos, com `netdev_budget` de 300 para 600 e `netdev_budget_usecs` de 2.000 para 4.000. A configuração de mídia do servidor foi restaurada para 40 ms e 15 Mb/s. Apesar de atingir 50 participantes, 50 câmeras e 50 microfones ativos, o ensaio foi interrompido durante o aquecimento porque o limiar de descartes foi excedido. Foram medidos 1.149.054 descartes na fila da interface desde a preparação, com pico de 20.001 pacotes. O ajuste RPS e os dois valores de orçamento de rede foram revertidos. A API retornou HTTP 200 e as salas e credenciais técnicas foram removidas. [Ensaio RPS](https://github.com/LexxusApp/V2AxeCloud/actions/runs/52618893035)

Os resultados mantêm a reprovação da sala de 50 pessoas na VPS. Eles dão evidência para solicitar diagnóstico da capacidade de saída e da interface virtual ao provedor, incluindo a hipótese de limite de pacotes por segundo e a disponibilidade de multiqueue virtio.

## Correção na interface

O cliente usava a assinatura automática do LiveKit ao entrar na chamada. A tela cancelava os vídeos fora da página depois que as publicações apareciam. Agora o cliente entra com assinatura explícita. Ele solicita os microfones, o áudio das apresentações e os vídeos visíveis. Na troca de página, encerra as assinaturas da página anterior antes de abrir as novas.

O teste com 50 publicações simuladas verificou que são solicitados os 49 microfones remotos, apenas as câmeras da página ativa e o áudio e vídeo da apresentação. Passaram também 72 cenários de layout, 27 testes do módulo e uma chamada WebRTC de dois navegadores usando o componente real, com RTP de áudio recebido e quadros de vídeo decodificados nos dois sentidos.

A correção foi publicada nos painéis do zelador e do membro na versão `pilot-my96b3er-d8a8ee94`. A versão dos dois painéis e a saúde da API foram verificadas no domínio público. O teste de 550 kb/s ocorreu apenas nos navegadores do ensaio.

## Homologação para os zeladores

A próxima comparação deve usar mídia isolada da VPS do aplicativo, mantendo nela a página, a autorização e o vínculo entre zeladores e membros. Como referência de tamanho, 300 saídas de câmera a 800 kb/s e 2.450 saídas de áudio a 48 kb/s somam aproximadamente 358 Mb/s de mídia nos tetos nominais, antes dos cabeçalhos, retransmissões e picos.

A liberação depende de uma sala de 50 pessoas com todos os dispositivos ativos, conexão direta e TURN/TLS, testes em redes móveis e fixas do público e uma sessão longa com troca de páginas, entradas e saídas e compartilhamento de tela. A validação deve medir perda RTP por pessoa, ocultação de perdas de áudio, congelamentos, reconexões e descartes da interface. A confirmação de capacidade de uma sala precede a homologação de várias salas simultâneas.
