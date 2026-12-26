-- A paid order and its items/delivery history outlive the member registration.
begin;
set local lock_timeout='5s';
alter table public.pedidos add column if not exists filho_nome text;
update public.pedidos p set filho_nome=f.nome from public.filhos_de_santo f
 where p.filho_id=f.id and p.filho_nome is null;
drop trigger if exists member_history_reference on public.pedidos;
create trigger member_history_reference before insert or update of filho_id on public.pedidos
 for each row execute function public.member_history_live_reference('filho_id','filho_nome');
alter table public.pedidos drop constraint if exists pedidos_filho_id_fkey;
alter table public.pedidos add constraint pedidos_filho_id_fkey
 foreign key(filho_id) references public.filhos_de_santo(id) on delete set null;
notify pgrst,'reload schema';
commit;
