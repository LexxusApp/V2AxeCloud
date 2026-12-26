-- Run only against an isolated schema-only clone, never the production database.
begin;
set local session_replication_role=replica;
insert into auth.users(id,email) values('fad75b91-d2eb-4805-b5a3-c19e8a073bed','care-validation@example.test') on conflict(id) do nothing;
insert into public.perfil_lider(id,email,tenant_id,nome_terreiro) values('fad75b91-d2eb-4805-b5a3-c19e8a073bed','care-validation@example.test','fad75b91-d2eb-4805-b5a3-c19e8a073bed','Teste de concorrência') on conflict(id) do nothing;
set local session_replication_role=origin;
insert into public.care_people(id,tenant_id,name) values('11111111-1111-4111-8111-111111111111','fad75b91-d2eb-4805-b5a3-c19e8a073bed','Consulente de validação');
insert into public.care_services(id,tenant_id,name,duration_minutes,price_cents,public_booking) values('22222222-2222-4222-8222-222222222222','fad75b91-d2eb-4805-b5a3-c19e8a073bed','Consulta de validação',30,5000,true);
insert into public.almoxarifado(id,tenant_id,lider_id,item,quantidade_atual,quantidade_minima) values('33333333-3333-4333-8333-333333333333','fad75b91-d2eb-4805-b5a3-c19e8a073bed','fad75b91-d2eb-4805-b5a3-c19e8a073bed','Material de validação',5,0);
insert into public.piloto_estoque_itens(item_id,tenant_id) values('33333333-3333-4333-8333-333333333333','fad75b91-d2eb-4805-b5a3-c19e8a073bed');
insert into public.care_quotes(id,tenant_id,person_id,status,total_cents) values
 ('44444444-4444-4444-8444-444444444444','fad75b91-d2eb-4805-b5a3-c19e8a073bed','11111111-1111-4111-8111-111111111111','sent',8000),
 ('55555555-5555-4555-8555-555555555555','fad75b91-d2eb-4805-b5a3-c19e8a073bed','11111111-1111-4111-8111-111111111111','sent',8000);
insert into public.care_quote_materials(tenant_id,quote_id,item_id,quantity_milli) values
 ('fad75b91-d2eb-4805-b5a3-c19e8a073bed','44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333',5000),
 ('fad75b91-d2eb-4805-b5a3-c19e8a073bed','55555555-5555-4555-8555-555555555555','33333333-3333-4333-8333-333333333333',5000);
update public.care_settings set weekly_hours=(select jsonb_agg(jsonb_build_object('weekday',d,'start','08:00','end','22:00')) from generate_series(0,6) d);
commit;
