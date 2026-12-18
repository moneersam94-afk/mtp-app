-- Task 1.10b. Only events written after this migration enter the email queue. The
-- outbox is immutable; channel-specific delivery state belongs in its own private table.
create table private.notification_email_deliveries (
  outbox_id bigint primary key references public.notification_outbox (id),
  recipient text not null,
  language text not null check (language in ('ar', 'en')),
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'skipped', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  first_attempt_at timestamptz,
  next_attempt_at timestamptz not null default pg_catalog.now(),
  lease_until timestamptz,
  lease_token uuid,
  sent_at timestamptz,
  provider_id text,
  failure_reason text
);
alter table private.notification_email_deliveries enable row level security;
revoke all on private.notification_email_deliveries from public, anon, authenticated, service_role;
create index notification_email_pending on private.notification_email_deliveries (next_attempt_at, outbox_id)
  where status in ('queued', 'sending');
create index notification_email_attempts on private.notification_email_deliveries (first_attempt_at)
  where first_attempt_at is not null;

-- The currently agreed email defaults are money, security, support and levels.
-- Individually locked events (including admin alerts and participants' results) always arrive.
create function private.email_notification_enabled(p_user uuid, p_category text, p_locked boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_locked or coalesce((select p.enabled from public.notification_preferences p
    where p.user_id = p_user and p.category = p_category and p.channel = 'email'), p_category = 'levels');
$$;
revoke all on function private.email_notification_enabled(uuid, text, boolean) from public, anon, authenticated, service_role;

create or replace function public.get_my_notification_preferences()
returns table (category text, channel text, enabled boolean, locked boolean)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  return query
  select c.category, ch.channel,
    case when ch.channel = 'email' then private.email_notification_enabled(me, c.category, c.locked)
      else c.locked or coalesce(p.enabled, true) end, c.locked
  from (values (1, 'security', true), (2, 'money', true), (3, 'support', true), (4, 'trades', false),
    (5, 'team', false), (6, 'levels', false), (7, 'academy', false), (8, 'demo', false),
    (9, 'announcements', false)) as c (position, category, locked)
  cross join (values (1, 'in_app'), (2, 'email'), (3, 'push')) as ch (position, channel)
  left join public.notification_preferences p
    on p.user_id = me and p.category = c.category and p.channel = ch.channel
  order by c.position, ch.position;
end;
$$;

create function private.queue_notification_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into private.notification_email_deliveries (outbox_id, recipient, language)
  select new.id, u.email, p.language
  from auth.users u join public.profiles p on p.id = u.id
  join public.notification_events ev on ev.event = new.event
  where u.id = new.user_id and u.email is not null and u.email_confirmed_at is not null
    and u.deleted_at is null and private.email_notification_enabled(u.id, ev.category, ev.locked);
  return new;
end;
$$;
revoke all on function private.queue_notification_email() from public, anon, authenticated, service_role;
create trigger queue_notification_email after insert on public.notification_outbox
  for each row execute function private.queue_notification_email();

-- The worker receives only claimed rows and an unguessable lease token. A crash can be
-- retried with the same provider idempotency key until the 24-hour provider window ends.
-- Claiming is serialized briefly, independently of money transactions, for the hourly cap.
create function public.claim_notification_email(p_limit integer default 10)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job record;
  stamp timestamptz := pg_catalog.now();
  token uuid;
  jobs jsonb := '[]'::jsonb;
  reason text;
  hourly integer;
begin
  if p_limit is null or p_limit not between 1 and 20 then
    raise exception 'Invalid email batch size' using errcode = 'invalid_parameter_value';
  end if;
  if not pg_catalog.pg_try_advisory_xact_lock(881005, 1) then return jobs; end if;
  hourly := private.setting_numeric('notifications.hourly_limit')::integer;
  for job in
    select d.*, o.user_id, o.event, o.payload, o.dedupe_key, ev.category, ev.locked,
      u.email as current_email, u.email_confirmed_at, u.deleted_at
    from private.notification_email_deliveries d
    join public.notification_outbox o on o.id = d.outbox_id
    join public.notification_events ev on ev.event = o.event
    join auth.users u on u.id = o.user_id
    where d.status in ('queued', 'sending') and d.next_attempt_at <= stamp
      and (d.lease_until is null or d.lease_until <= stamp)
    order by (o.event = 'security.email_code') desc, d.next_attempt_at, d.outbox_id
    limit p_limit * 10 for update of d skip locked
  loop
    exit when pg_catalog.jsonb_array_length(jobs) >= p_limit;
    reason := null;
    if job.current_email is distinct from job.recipient or job.email_confirmed_at is null or job.deleted_at is not null then
      reason := 'recipient_changed';
    elsif not private.email_notification_enabled(job.user_id, job.category, job.locked) then
      reason := 'muted';
    elsif job.event = 'security.email_code' and not exists (
      select 1 from public.email_challenges c where c.id = case
        when job.dedupe_key ~ '^email-code:[0-9]{1,18}$' then pg_catalog.substr(job.dedupe_key, 12)::bigint end
        and c.user_id = job.user_id and c.expires_at > stamp and c.confirmed_at is null
        and (case c.purpose when 'withdrawal' then exists (
          select 1 from public.withdrawals w where w.id = c.target_id and w.status = 'awaiting_email')
          else exists (select 1 from public.withdrawal_addresses a where a.id = c.target_id and a.status = 'awaiting_email') end)
    ) then reason := 'code_expired_or_closed';
    elsif job.first_attempt_at is not null and job.first_attempt_at <= stamp - interval '23 hours' then
      update private.notification_email_deliveries set status = 'failed', failure_reason = 'idempotency_window',
        lease_until = null, lease_token = null where outbox_id = job.outbox_id;
      continue;
    elsif not job.locked and job.first_attempt_at is null and (
      select pg_catalog.count(*) from private.notification_email_deliveries d
      join public.notification_outbox o on o.id = d.outbox_id
      join public.notification_events ev on ev.event = o.event
      where o.user_id = job.user_id and not ev.locked and d.first_attempt_at > stamp - interval '1 hour'
    ) >= hourly then reason := 'hourly_limit';
    end if;
    if reason is not null then
      update private.notification_email_deliveries set status = 'skipped', failure_reason = reason,
        lease_until = null, lease_token = null where outbox_id = job.outbox_id;
      continue;
    end if;
    token := pg_catalog.gen_random_uuid();
    update private.notification_email_deliveries set status = 'sending', attempts = attempts + 1,
      first_attempt_at = coalesce(first_attempt_at, stamp), lease_until = stamp + interval '2 minutes',
      lease_token = token where outbox_id = job.outbox_id;
    jobs := jobs || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', job.outbox_id::text, 'token', token, 'recipient', job.recipient, 'language', job.language,
      'event', job.event, 'payload', job.payload));
  end loop;
  return jobs;
end;
$$;

create function public.finish_notification_email(p_id text, p_token uuid, p_result text, p_provider_id text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  row_id bigint;
  stamp timestamptz := pg_catalog.now();
begin
  if p_id is null or p_id !~ '^[0-9]+$' or p_result is null or p_result not in ('sent', 'retry', 'failed')
    or (p_result = 'sent' and (p_provider_id is null or pg_catalog.length(p_provider_id) not between 1 and 100)) then
    raise exception 'Invalid email delivery result' using errcode = 'invalid_parameter_value';
  end if;
  update private.notification_email_deliveries d
  set status = case when p_result = 'retry' then 'queued' else p_result end,
    next_attempt_at = stamp + least(30, (2 ^ least(d.attempts - 1, 5))::integer) * interval '1 minute',
    lease_until = null, lease_token = null,
    sent_at = case when p_result = 'sent' then stamp else null end,
    provider_id = case when p_result = 'sent' then p_provider_id else null end,
    failure_reason = case when p_result = 'sent' then null else p_result end
  where d.outbox_id = p_id::bigint and d.status = 'sending' and d.lease_token = p_token
  returning d.outbox_id into row_id;
  if row_id is null then return false; end if;
  if p_result = 'sent' then
    update public.notification_outbox set delivered_at = stamp where id = row_id and delivered_at is null;
  end if;
  return true;
end;
$$;

revoke all on function public.claim_notification_email(integer) from public, anon, authenticated, service_role;
revoke all on function public.finish_notification_email(text, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.claim_notification_email(integer) to service_role;
grant execute on function public.finish_notification_email(text, uuid, text, text) to service_role;

-- The scheduled edge worker is inert until both project-specific Vault settings exist.
create function private.run_notification_email()
returns void language plpgsql security definer set search_path = '' as $$
declare url text; token text;
begin
  begin
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1' into url using 'notification_email_url';
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1' into token using 'notification_email_token';
  exception when undefined_table or invalid_schema_name then return;
  end;
  if url is null or token is null then return; end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 55000)'
    using url, pg_catalog.jsonb_build_object('content-type', 'application/json', 'x-notification-token', token), '{}'::jsonb;
end;
$$;
revoke all on function private.run_notification_email() from public, anon, authenticated, service_role;
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron')
    and exists (select 1 from pg_catalog.pg_extension where extname = 'pg_net') then
    perform cron.schedule('notification-email', '* * * * *', 'select private.run_notification_email()');
  end if;
end;
$$;
