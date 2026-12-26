# Exclusão de membro e encerramento de acesso

Excluir `filhos_de_santo` encerra o vínculo do membro. A conta técnica em `auth.users` pode continuar existindo para preservar referências históricas, mas sua presença não autoriza acesso ao terreiro.

A migration `20261207230000_revoke_deleted_member_sessions.sql` remove sessões e tokens de renovação após a exclusão do último vínculo. A migration também trata contas de membros que já estavam sem cadastro. Uma conta independente de zeladoria é preservada; um endereço técnico `@axecloud.internal` não pode ser convertido em gestor por um perfil residual.

`api/lib/memberSessionAccess.ts` exige vínculo atual por `user_id`. `verifyUser.ts` repete essa verificação mesmo quando o JWT está no cache. O middleware em `api/lib/memberSessionMiddleware.ts` executa antes do roteamento das interfaces: um token de membro excluído recebe HTTP 401 com `MEMBER_ACCESS_REVOKED`, inclusive nas APIs de perfil, dados da casa, conversas e seleção de interface. Os cookies das interfaces são expirados. Falha do banco retorna indisponibilidade e não é interpretada como exclusão.

O portal do membro não retorna mais a `/dashboard?classic=1` quando a autorização falha. O aplicativo antigo contém uma barreira que valida o vínculo antes de renderizar a área de um membro e volta a verificá-lo ao recuperar foco. As duas interfaces encerram somente a sessão local correspondente ao membro removido, sem alterar `SYSTEM_VERSION` ou desconectar os demais usuários.

Validação: `tests/deletedMemberSession.test.ts` cobre cache, identidade removida, perfil residual, conta independente de zeladoria, indisponibilidade e cookies. Os testes de integração em `artifacts/deleted-member-access-20261207` mantiveram as duas interfaces abertas durante uma exclusão real de cadastro temporário; ambas voltaram ao login, o token anterior foi recusado e outro membro e o zelador mantiveram acesso. Os cadastros temporários foram removidos ao terminar.
