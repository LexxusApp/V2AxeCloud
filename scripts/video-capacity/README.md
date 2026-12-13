# Diagnóstico de capacidade de videoconferência

Execução manual e limitada: cinco VMs independentes, dez participantes por VM,
uma sala de cinquenta pessoas, todas publicando áudio Opus e vídeo VP8 com
simulcast de 180p/360p/540p. Cada participante recebe 49 áudios e até seis vídeos,
conforme a paginação do produto. Um participante usa Chromium e registra também
decodificação, perda, jitter e congelamentos pelo navegador.

São duas etapas de dez minutos: mídia direta e mídia obrigatoriamente via TURN
TLS. A regra de bloqueio de UDP existe somente nas VMs descartáveis do teste.
A medição começa por uma barreira na metadata da sala, após os cinquenta
participantes publicarem ambos os dispositivos e estabilizarem as assinaturas.

O controlador provisiona tokens temporários de participante restritos às duas
salas de diagnóstico; não exporta chave administrativa, segredo TURN, chave SSH
ou credenciais de usuários. Os tokens são secrets efêmeros do Actions e devem ser
removidos pelo controlador após a execução. Logs e artefatos não contêm tokens.
Não existe cron, deploy, alteração do banco nem envio de notificações.

O teste é inválido se qualquer gerador tiver CPU p95 >=80%, menos de 2 GiB de
memória disponível, descartes UDP ou execução incompleta. Aprovação exige todos
os fluxos esperados, ausência de falhas/reconexões, perda agregada <=0,5%, perda
p95 por fluxo <=1%, conferência com Chromium e folga dos serviços na VPS.
Dez minutos aprovados demonstram a carga ensaiada; não garantem todas as redes
dos usuários, diferentes resoluções ou múltiplas salas simultâneas.

`pkg/provider` deriva de LiveKit CLI v2.20.2, Apache-2.0 (LICENSE). Alterações:
perfil VP8 correspondente ao módulo (540p 25fps/800 kbps, 360p 20fps/450 kbps,
180p 20fps/160 kbps). Os arquivos study usam padrão sintético testsrc2; os sete
áudios vêm das amostras distribuídas pelo CLI. O cliente diagnóstico usa tokens
por participante, leitura RTP em buffer reutilizável e monitoramento independente.
