begin;
set local lock_timeout='2s';
create function public.ax31_confirm_caixinha(p_tenant uuid,p_meta uuid,p_donation uuid,p_status text) returns boolean language plpgsql security invoker set search_path=pg_catalog,public as $fn$
declare v_amount numeric; v_title text; v_status text;
begin
 if p_status is null or p_status not in ('confirmado','rejeitado') then raise exception 'Status invalido'; end if;
 select titulo into v_title from public.caixinha_metas where id=p_meta and tenant_id=p_tenant for update;
 if not found then return false; end if;
 select valor,status into v_amount,v_status from public.caixinha_doacoes where id=p_donation and meta_id=p_meta for update;
 if not found then return false; end if;
 if v_status=p_status then return true; end if;
 if v_status is distinct from 'pendente' then return false; end if;
 if p_status='confirmado' and (v_amount is null or v_amount<=0 or v_amount::text in ('NaN','Infinity','-Infinity')) then return false; end if;
 update public.caixinha_doacoes set status=p_status where id=p_donation and meta_id=p_meta;
 if p_status='confirmado' then
 update public.caixinha_metas set valor_atual=coalesce(valor_atual,0)+v_amount where id=p_meta and tenant_id=p_tenant;
 insert into public.financeiro(tipo,valor,categoria,data,descricao,tenant_id,lider_id) values ('entrada',v_amount,'Doação Caixinha',current_date,'Doação Caixinha - Meta: '||coalesce(v_title,''),p_tenant,p_tenant);
 end if;
 return true;
end;
$fn$;
revoke all on function public.ax31_confirm_caixinha(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.ax31_confirm_caixinha(uuid,uuid,uuid,text) to service_role;
commit;
