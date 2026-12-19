-- Passkeys (1.9f) are stored and verified by Supabase Auth. Every change emits a
-- locked notice in the same transaction, even when the Auth API is called directly.
alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('security.passkey_registered', 'security', true, true),
  ('security.passkey_renamed', 'security', true, true),
  ('security.passkey_deleted', 'security', true, true);
alter table public.notification_events enable trigger guard;

create function private.notify_passkey()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.notify_security(new.user_id, 'security.passkey_registered');
  elsif tg_op = 'UPDATE' then
    if new.friendly_name is distinct from old.friendly_name then
      perform private.notify_security(new.user_id, 'security.passkey_renamed');
    end if;
  elsif exists (select 1 from auth.users u where u.id = old.user_id and u.deleted_at is null) then
    perform private.notify_security(old.user_id, 'security.passkey_deleted');
  end if;
  return null;
end;
$$;

create trigger notify_passkey after insert or update of friendly_name or delete on auth.webauthn_credentials
for each row execute function private.notify_passkey();

revoke all on function private.notify_passkey() from public, anon, authenticated, service_role;
