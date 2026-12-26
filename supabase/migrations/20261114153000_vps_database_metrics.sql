begin;

create or replace function public.admin_vps_database_metrics()
returns jsonb
language sql
security definer
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'connections', (select count(*) from pg_stat_activity where datname = current_database()),
    'auth_connections', (select count(*) from pg_stat_activity where datname = current_database() and usename = 'supabase_auth_admin'),
    'max_connections', current_setting('max_connections')::integer,
    'database_bytes', pg_database_size(current_database()),
    'uptime_seconds', extract(epoch from clock_timestamp() - pg_postmaster_start_time())
  );
$$;

revoke all on function public.admin_vps_database_metrics() from public, anon, authenticated;
grant execute on function public.admin_vps_database_metrics() to service_role;

commit;
