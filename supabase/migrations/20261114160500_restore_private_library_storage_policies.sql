-- Restore storage RLS policies omitted by the VPS migration.
begin;
drop policy if exists pilot_pdf_insert on storage.objects;
create policy pilot_pdf_insert on storage.objects for insert to authenticated with check(
 bucket_id='piloto_biblioteca_privada' and public.piloto_zelador_ativo(auth.uid())
 and name ~ ('^'||auth.uid()::text||'/private/[0-9a-f-]{36}\.pdf$'));
drop policy if exists pilot_pdf_read on storage.objects;
create policy pilot_pdf_read on storage.objects for select to authenticated using(
 bucket_id='piloto_biblioteca_privada' and (
  (public.piloto_zelador_ativo(auth.uid()) and name like auth.uid()::text||'/private/%') or exists(
   select 1 from public.piloto_biblioteca_privada b
   where b.storage_path=objects.name and public.piloto_pode_ler_pdf(b.id))));
drop policy if exists pilot_pdf_delete on storage.objects;
create policy pilot_pdf_delete on storage.objects for delete to authenticated using(
 bucket_id='piloto_biblioteca_privada' and public.piloto_zelador_ativo(auth.uid())
 and name like auth.uid()::text||'/private/%');
drop policy if exists pilot_pdf_read_guard on storage.objects;
create policy pilot_pdf_read_guard on storage.objects as restrictive for select to authenticated using(
 bucket_id<>'piloto_biblioteca_privada' or (public.piloto_zelador_ativo(auth.uid()) and name like auth.uid()::text||'/private/%')
 or exists(select 1 from public.piloto_biblioteca_privada b
  where b.storage_path=objects.name and public.piloto_pode_ler_pdf(b.id)));
drop policy if exists pilot_pdf_insert_guard on storage.objects;
create policy pilot_pdf_insert_guard on storage.objects as restrictive for insert to authenticated with check(
 bucket_id<>'piloto_biblioteca_privada' or public.piloto_zelador_ativo(auth.uid()));
drop policy if exists pilot_pdf_delete_guard on storage.objects;
create policy pilot_pdf_delete_guard on storage.objects as restrictive for delete to authenticated using(
 bucket_id<>'piloto_biblioteca_privada' or public.piloto_zelador_ativo(auth.uid()));
drop policy if exists pilot_pdf_operation_guard on storage.objects;
create policy pilot_pdf_operation_guard on storage.objects as restrictive for select to authenticated using(
 bucket_id<>'piloto_biblioteca_privada' or storage.allow_only_operation('object.get_authenticated')
 or (public.piloto_zelador_ativo(auth.uid())
  and storage.allow_any_operation(array['object.upload','object.delete','object.delete_many'])));


drop policy if exists pilot_pdf_update_guard on storage.objects;
create policy pilot_pdf_update_guard on storage.objects as restrictive for update to authenticated using(bucket_id<>'piloto_biblioteca_privada') with check(bucket_id<>'piloto_biblioteca_privada');

commit;
