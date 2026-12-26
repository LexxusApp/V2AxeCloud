begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

-- person.save already checks tenant, care/manage, version and request id.
-- Guard the status transition in the database so older clients follow the
-- same rules. No clinical, financial or inventory history is deleted.
create or replace function public.care_person_archive_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.active is not distinct from new.active then return new;end if;
 if not new.active then
 if exists(select 1 from public.care_appointments where tenant_id=old.tenant_id and person_id=old.id and status in ('confirmed','in_progress')) then
  raise exception 'Antes de remover o consulente, conclua ou cancele os horários em aberto na agenda.' using errcode='22023';
 end if;
 if exists(select 1 from public.care_quotes where tenant_id=old.tenant_id and person_id=old.id and status in ('draft','sent','approved','executing')) then
  raise exception 'Antes de remover o consulente, conclua ou cancele os trabalhos em aberto na ficha.' using errcode='22023';
 end if;
 end if;
 -- Restoring an older inactive record must not revive a previously verified login.
 update public.care_sessions set revoked_at=now() where tenant_id=old.tenant_id and person_id=old.id and revoked_at is null;
 delete from public.care_otp where tenant_id=old.tenant_id and phone in (select phone from public.care_identities where tenant_id=old.tenant_id and person_id=old.id);
 update public.care_identities set active=false where tenant_id=old.tenant_id and person_id=old.id;
 return new;
end $$;
revoke all on function public.care_person_archive_guard() from public,anon,authenticated;
grant execute on function public.care_person_archive_guard() to service_role;
drop trigger if exists care_person_archive_guard on public.care_people;
create trigger care_person_archive_guard before update of active on public.care_people
for each row execute function public.care_person_archive_guard();

notify pgrst,'reload schema';
commit;
