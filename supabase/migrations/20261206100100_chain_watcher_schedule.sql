-- Runs the chain watcher every minute (task 1.3). The database's scheduler (pg_cron) calls
-- the chain-watcher Edge Function over HTTP (pg_net), with a token both sides know.
--
-- The address and the token are read from Vault, where the owner stores them in each
-- project (docs/WALLET_SETUP.md):
--   chain_watcher_url    https://<project>.supabase.co/functions/v1/chain-watcher
--   chain_watcher_token  the same value as the function's CHAIN_WATCHER_TOKEN secret
-- Until both exist, each run does nothing, so a project without them (local, CI) is safe.

create function private.run_chain_watcher()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  url text;
  token text;
begin
  -- Dynamic, so this function exists even where Vault or pg_net do not.
  begin
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1'
      into url using 'chain_watcher_url';
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1'
      into token using 'chain_watcher_token';
  exception when undefined_table or invalid_schema_name then
    return;
  end;
  if url is null or token is null then
    return;
  end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 55000)'
    using url,
      pg_catalog.jsonb_build_object('content-type', 'application/json', 'x-watcher-token', token),
      '{}'::jsonb;
end;
$$;

revoke all on function private.run_chain_watcher() from public, anon, authenticated, service_role;

-- Scheduled only where the scheduler and HTTP extensions exist (every Supabase project).
do $$
begin
  if exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron')
    and exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_net')
  then
    create extension if not exists pg_cron with schema pg_catalog;
    create extension if not exists pg_net with schema extensions;
    perform cron.schedule('chain-watcher', '* * * * *', 'select private.run_chain_watcher()');
  end if;
end;
$$;
