# Aviso de autocadastro ao zelador

Depois de concluir o cadastro pelo link (com verificação por WhatsApp ou SMS), o membro permanece ativo e pode entrar normalmente. A API devolve sucesso antes de iniciar o aviso ao zelador. Não há etapa de aprovação ou alteração de senha/status pelo aviso.

O destinatário é o contato privado do titular retornado por `receipt_whatsapp_owner`, com vínculo e situação da casa conferidos no servidor. O aviso contém nome da casa, nome do membro, WhatsApp confirmado e link do painel, sem senha, código ou token de convite. Cadastros manuais não acionam este aviso.

Template dedicado: `axecloud_membro_autocadastro_zelador_v1`, idioma `pt_BR`, categoria Utility. A definição e os exemplos ficam em `lib/memberSelfRegistrationNotice.ts`, e o provisionamento/consulta de aprovação em `scripts/meta-whatsapp-self-registration-notice-template.ts`. A ativação depende da confirmação APPROVED na Graph API.

Cabeçalho: "Novo autocadastro de membro". Corpo:

> Um membro concluiu o cadastro pelo link da casa.
>
> **Casa:** [nome da casa]  
> **Membro:** [nome do membro]  
> **WhatsApp:** [telefone formatado]
>
> O cadastro foi concluído e o acesso está liberado. Confira os dados na ficha do membro pelo painel.

Botão: "Ver membros da casa", apontando para `https://axecloud.com.br/dashboard?tab=children`. As quebras ficam no texto fixo do template; cada parâmetro contém apenas uma linha. O template genérico `aviso_geral_axecloud` permanece intacto para outros avisos.

A chave persistida `member-self-registration-owner:[casa]:[membro]` protege solicitações simultâneas/repetidas e resultados incertos contra novo disparo. A chave geral de envios da casa é respeitada. Entre 22h e 08h (Brasília), o aviso segue para a fila noturna; não é autenticação. Na retomada, o servidor confere novamente o titular e seu telefone e se o membro continua ativo naquela casa. Um contato alterado ou um membro removido cancela o aviso pendente.

Falhas no aviso são registradas no servidor e, se o transporte chegou a iniciar, no histórico de entregas. O cadastro concluído não é desfeito nem fica aguardando a entrega. Não há disparo retroativo de cadastros anteriores.

Validação: `tests/memberSelfRegistrationWhatsApp.test.ts`, `tests/memberSelfRegistration.test.ts`, `tests/nightMode.test.ts` e `tests/tenantDispatchPolicy.test.ts`, com provedor simulado e sem mensagens reais de teste.
