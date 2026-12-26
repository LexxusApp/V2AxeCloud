-- Keep actor-parameterized operations callable only by the backend.
revoke execute on function
  public.comprovante_actor_zelador(uuid,uuid),
  public.comprovante_actor_gestor_financeiro(uuid,uuid),
  public.decidir_envio_comprovante(uuid,uuid,text,jsonb),
  public.registrar_envio_comprovante(uuid,uuid,uuid,uuid,uuid,text,text,text,integer),
  public.piloto_registrar_envio_comprovante(uuid,uuid,uuid,uuid,uuid,text,text,text,integer),
  public.registrar_lancamento_manual(uuid,uuid,uuid,jsonb)
from public, anon, authenticated;

grant execute on function
  public.comprovante_actor_zelador(uuid,uuid),
  public.comprovante_actor_gestor_financeiro(uuid,uuid),
  public.decidir_envio_comprovante(uuid,uuid,text,jsonb),
  public.registrar_envio_comprovante(uuid,uuid,uuid,uuid,uuid,text,text,text,integer),
  public.piloto_registrar_envio_comprovante(uuid,uuid,uuid,uuid,uuid,text,text,text,integer),
  public.registrar_lancamento_manual(uuid,uuid,uuid,jsonb)
to service_role;

revoke execute on function public.piloto_preservar_cobranca_comprovante() from public, anon, authenticated;

-- Signed-in owners and managers still need these for the permissions UI and RLS.
revoke execute on function
  public.piloto_definir_coadministrador(uuid,uuid,boolean),
  public.piloto_is_coadministrador(uuid,uuid),
  public.piloto_listar_coadministradores(uuid),
  public.piloto_salvar_permissoes_coadministrador(uuid,uuid,jsonb,boolean),
  public.piloto_tem_permissao(uuid,uuid,text,text)
from public, anon;

notify pgrst, 'reload schema';
