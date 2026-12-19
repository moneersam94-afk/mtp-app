-- 1.10c. No existing outbox row is copied into either new channel queue.
create table private.notification_delivery_schedules (
  user_id uuid primary key references auth.users(id),
  timezone text not null,
  quiet_start time,
  quiet_end time,
  digest_time time,
  check ((quiet_start is null) = (quiet_end is null)),
  check (quiet_start is distinct from quiet_end or quiet_start is null)
);
alter table private.notification_delivery_schedules enable row level security;
revoke all on private.notification_delivery_schedules from public, anon, authenticated, service_role;

create table private.notification_push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id),
  session_id uuid not null references auth.sessions(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_secret text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.notification_push_subscriptions enable row level security;
revoke all on private.notification_push_subscriptions from public, anon, authenticated, service_role;
create index notification_push_subscriptions_user on private.notification_push_subscriptions(user_id);
create index notification_push_subscriptions_session on private.notification_push_subscriptions(session_id);

-- Only browser push providers, never an arbitrary server supplied by a client.
create function private.valid_push_endpoint(p_endpoint text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(length(p_endpoint) between 30 and 2048 and p_endpoint ~
    '^https://(fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|[a-z0-9-]+[.]push[.]apple[.]com|([a-z0-9-]+[.])*notify[.]windows[.]com|([a-z0-9-]+[.])*wns[.]windows[.]com)/[^[:space:]#]+$', false);
$$;

create function private.my_push_session()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare sid uuid;
begin
  sid := (auth.jwt() ->> 'session_id')::uuid;
  if not exists(select 1 from auth.sessions s where s.id = sid and s.user_id = auth.uid()
      and (s.not_after is null or s.not_after > now())) then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  return sid;
end;
$$;

create function public.register_my_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare sid uuid := private.my_push_session();
  result bigint;
begin
  if not private.valid_push_endpoint(p_endpoint)
      or p_p256dh is null or p_p256dh !~ '^B[A-Za-z0-9_-]{86}$'
      or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'Invalid browser subscription' using errcode = 'invalid_parameter_value';
  end if;
  insert into private.notification_push_subscriptions as s (user_id, session_id, endpoint, p256dh, auth_secret)
  values (auth.uid(), sid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set session_id = excluded.session_id, p256dh = excluded.p256dh,
    auth_secret = excluded.auth_secret, updated_at = now()
    where s.user_id = auth.uid()
  returning id into result;
  return result is not null;
end;
$$;

create function public.has_my_push_subscription(p_endpoint text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from private.notification_push_subscriptions s
    where s.user_id = auth.uid() and s.session_id = private.my_push_session() and s.endpoint = p_endpoint);
$$;

create function public.remove_my_push_subscription(p_endpoint text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = 'insufficient_privilege'; end if;
  delete from private.notification_push_subscriptions where user_id = auth.uid() and endpoint = p_endpoint;
end;
$$;

create function private.push_notification_enabled(p_user uuid, p_category text, p_locked boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_locked or coalesce((select enabled from public.notification_preferences
    where user_id = p_user and category = p_category and channel = 'push'),
    p_category in ('trades','team','academy','demo'));
$$;

create or replace function public.get_my_notification_preferences()
returns table (category text, channel text, enabled boolean, locked boolean)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first' using errcode = 'insufficient_privilege'; end if;
  return query
  select c.category, ch.channel,
    case ch.channel
      when 'email' then private.email_notification_enabled(me, c.category, c.locked)
      when 'push' then private.push_notification_enabled(me, c.category, c.locked)
      else c.locked or coalesce(p.enabled, true) end, c.locked
  from (values (1, 'security', true), (2, 'money', true), (3, 'support', true),
    (4, 'trades', false), (5, 'team', false), (6, 'levels', false),
    (7, 'academy', false), (8, 'demo', false), (9, 'announcements', false)) as c(position,category,locked)
  cross join (values (1,'in_app'),(2,'email'),(3,'push')) as ch(position,channel)
  left join public.notification_preferences p on p.user_id=me and p.category=c.category and p.channel=ch.channel
  order by c.position,ch.position;
end;
$$;

create function public.get_my_delivery_schedule()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_build_object('timezone', timezone,
    'quiet_start', left(quiet_start::text,5), 'quiet_end', left(quiet_end::text,5),
    'digest_time', left(digest_time::text,5))
    from private.notification_delivery_schedules where user_id = auth.uid()), '{}'::jsonb);
end;
$$;

create function private.next_digest_at(p_stamp timestamptz, p_timezone text, p_time time)
returns timestamptz language sql stable set search_path = '' as $$
  select (date(p_stamp at time zone p_timezone) + p_time +
    case when (p_stamp at time zone p_timezone)::time >= p_time then interval '1 day' else interval '0' end)
    at time zone p_timezone;
$$;

create table private.notification_digest_batches (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id),
  local_day date not null,
  recipient text not null,
  language text not null check (language in ('ar','en')),
  counts jsonb not null,
  status text not null default 'queued' check(status in ('queued','sending','sent','skipped','failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  first_attempt_at timestamptz,
  lease_until timestamptz,
  lease_token uuid,
  provider_id text,
  sent_at timestamptz,
  unique(user_id,local_day)
);
alter table private.notification_digest_batches enable row level security;
revoke all on private.notification_digest_batches from public, anon, authenticated, service_role;
create index notification_digest_batches_pending on private.notification_digest_batches(next_attempt_at)
  where status in ('queued','sending');

create table private.notification_digest_items (
  outbox_id bigint primary key references public.notification_outbox(id),
  user_id uuid not null references auth.users(id),
  recipient text not null,
  due_at timestamptz not null,
  batch_id bigint references private.notification_digest_batches(id),
  skipped boolean not null default false
);
alter table private.notification_digest_items enable row level security;
revoke all on private.notification_digest_items from public, anon, authenticated, service_role;
create index notification_digest_items_due on private.notification_digest_items(due_at,user_id)
  where batch_id is null and not skipped;
create index notification_digest_items_batch on private.notification_digest_items(batch_id);

create function public.set_my_delivery_schedule(p_timezone text, p_quiet_start text default null,
  p_quiet_end text default null, p_digest_time text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
  previous private.notification_delivery_schedules;
begin
  if me is null then raise exception 'Sign in first' using errcode = 'insufficient_privilege'; end if;
  select * into previous from private.notification_delivery_schedules where user_id=me;
  if p_timezone is null or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_timezone)
    or (p_quiet_start is null) <> (p_quiet_end is null)
    or (p_quiet_start is not null and p_quiet_start = p_quiet_end)
    or (p_quiet_start is not null and p_quiet_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
    or (p_quiet_end is not null and p_quiet_end !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
    or (p_digest_time is not null and p_digest_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then
    raise exception 'Invalid notification schedule' using errcode = 'invalid_parameter_value';
  end if;
  insert into private.notification_delivery_schedules(user_id,timezone,quiet_start,quiet_end,digest_time)
    values(me,p_timezone,p_quiet_start::time,p_quiet_end::time,p_digest_time::time)
    on conflict(user_id) do update set timezone=excluded.timezone,quiet_start=excluded.quiet_start,
      quiet_end=excluded.quiet_end,digest_time=excluded.digest_time;
  if p_digest_time is null then
    update private.notification_digest_items set skipped=true where user_id=me and batch_id is null;
    update private.notification_digest_batches set status='skipped',lease_token=null,lease_until=null
      where user_id=me and status='queued';
  elsif previous.timezone is distinct from p_timezone or previous.digest_time is distinct from p_digest_time::time then
    update private.notification_digest_items set due_at=private.next_digest_at(now(),p_timezone,p_digest_time::time)
      where user_id=me and batch_id is null and not skipped;
  end if;
end;
$$;

create function private.push_in_quiet_hours(p_user uuid,p_stamp timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select case when quiet_start < quiet_end
    then local_t >= quiet_start and local_t < quiet_end
    else local_t >= quiet_start or local_t < quiet_end end
    from private.notification_delivery_schedules s
    cross join lateral (select (p_stamp at time zone s.timezone)::time as local_t) t
    where s.user_id=p_user and quiet_start is not null),false);
$$;

create table private.notification_push_deliveries (
  id bigint generated always as identity primary key,
  subscription_id bigint not null references private.notification_push_subscriptions(id) on delete cascade,
  outbox_id bigint not null references public.notification_outbox(id),
  status text not null default 'queued' check(status in ('queued','sending','sent','skipped','failed')),
  attempts integer not null default 0,
  first_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  expires_at timestamptz not null,
  lease_until timestamptz,
  lease_token uuid,
  sent_at timestamptz,
  failure_reason text,
  unique(subscription_id,outbox_id)
);
alter table private.notification_push_deliveries enable row level security;
revoke all on private.notification_push_deliveries from public, anon, authenticated, service_role;
create index notification_push_pending on private.notification_push_deliveries(next_attempt_at,id)
  where status in ('queued','sending');
create index notification_push_outbox on private.notification_push_deliveries(outbox_id,first_attempt_at);

create function private.queue_notification_push()
returns trigger language plpgsql security definer set search_path = '' as $$
declare deadline timestamptz := now() + interval '1 day';
begin
  -- Confirmation codes remain email-only. A new trade must never arrive after its code expires.
  if new.event = 'security.email_code' then return new; end if;
  if new.event = 'trade.new' and new.payload ? 'closes_at' then
    begin
      deadline := least(deadline, (new.payload ->> 'closes_at')::timestamptz);
    exception when invalid_datetime_format or datetime_field_overflow then
      return new;
    end;
  end if;
  insert into private.notification_push_deliveries(subscription_id,outbox_id,expires_at)
  select s.id,new.id,deadline from private.notification_push_subscriptions s
  join public.notification_events e on e.event=new.event
  join auth.sessions a on a.id=s.session_id
  join auth.users u on u.id=s.user_id
  where s.user_id=new.user_id and u.deleted_at is null and (a.not_after is null or a.not_after > now())
    and private.push_notification_enabled(s.user_id,e.category,e.locked) and deadline > now();
  return new;
end;
$$;
create trigger queue_notification_push after insert on public.notification_outbox
  for each row execute function private.queue_notification_push();

create function public.claim_notification_push(p_limit integer default 10)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare stamp timestamptz := now();
  job record;
  jobs jsonb := '[]'::jsonb;
  token uuid;
  reason text;
  hourly integer;
begin
  if p_limit is null or p_limit not between 1 and 20 then
    raise exception 'Invalid push batch size' using errcode='invalid_parameter_value';
  end if;
  if not pg_try_advisory_xact_lock(881005,2) then return jobs; end if;
  hourly := private.setting_numeric('notifications.hourly_limit')::integer;
  for job in select d.*,s.user_id,s.endpoint,s.p256dh,s.auth_secret,e.category,e.locked,o.event,
      p.language,u.deleted_at,a.not_after
    from private.notification_push_deliveries d join private.notification_push_subscriptions s on s.id=d.subscription_id
    join public.notification_outbox o on o.id=d.outbox_id join public.notification_events e on e.event=o.event
    join public.profiles p on p.id=s.user_id join auth.users u on u.id=s.user_id join auth.sessions a on a.id=s.session_id
    where d.status in ('queued','sending') and d.next_attempt_at <= stamp
      and (d.lease_until is null or d.lease_until <= stamp)
    order by e.locked desc,d.next_attempt_at,d.id limit p_limit*10 for update of d skip locked
  loop
    exit when jsonb_array_length(jobs) >= p_limit;
    reason := null;
    if job.deleted_at is not null or job.not_after <= stamp then reason := 'session_ended';
    elsif job.expires_at <= stamp then reason := 'expired';
    elsif not private.push_notification_enabled(job.user_id,job.category,job.locked) then reason := 'muted';
    elsif job.category not in ('security','money','admin') and not (job.category='trades' and job.locked)
      and private.push_in_quiet_hours(job.user_id,stamp) then
      update private.notification_push_deliveries set status='queued',next_attempt_at=stamp+interval '5 minutes',
        lease_until=null,lease_token=null where id=job.id;
      continue;
    elsif not job.locked and job.first_attempt_at is null and not exists(
      select 1 from private.notification_push_deliveries d where d.outbox_id=job.outbox_id and d.first_attempt_at is not null
    ) and (select count(distinct d.outbox_id) from private.notification_push_deliveries d
      join public.notification_outbox o on o.id=d.outbox_id join public.notification_events e on e.event=o.event
      where o.user_id=job.user_id and not e.locked and d.first_attempt_at > stamp-interval '1 hour') >= hourly then
      reason := 'hourly_limit';
    end if;
    if reason is not null then
      update private.notification_push_deliveries set status='skipped',failure_reason=reason,lease_until=null,
        lease_token=null where id=job.id;
      continue;
    end if;
    token := gen_random_uuid();
    update private.notification_push_deliveries set status='sending',attempts=attempts+1,
      first_attempt_at=coalesce(first_attempt_at,stamp),lease_until=stamp+interval '2 minutes',lease_token=token
      where id=job.id;
    jobs := jobs || jsonb_build_array(jsonb_build_object('id',job.id::text,'outboxId',job.outbox_id::text,
      'token',token,'endpoint',job.endpoint,'p256dh',job.p256dh,'auth',job.auth_secret,
      'category',job.category,'language',job.language,'locked',job.locked,'expiresAt',job.expires_at));
  end loop;
  return jobs;
end;
$$;

create function public.finish_notification_push(p_id text,p_token uuid,p_result text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare job private.notification_push_deliveries;
begin
  if p_id is null or p_id !~ '^[0-9]{1,18}$' or p_result is null
    or p_result not in ('sent','retry','failed','expired_subscription') then
    raise exception 'Invalid push result' using errcode='invalid_parameter_value';
  end if;
  update private.notification_push_deliveries d set status=case when p_result='retry' then 'queued'
    when p_result='expired_subscription' then 'failed' else p_result end,
    next_attempt_at=now()+least(30,(2^least(d.attempts-1,5))::integer)*interval '1 minute',
    lease_token=null,lease_until=null,sent_at=case when p_result='sent' then now() end,
    failure_reason=case when p_result='sent' then null else p_result end
    where d.id=p_id::bigint and d.status='sending' and d.lease_token=p_token returning d.* into job;
  if job.id is null then return false; end if;
  if p_result='expired_subscription' then
    delete from private.notification_push_subscriptions where id=job.subscription_id;
  elsif p_result='sent' then
    update public.notification_outbox set delivered_at=now() where id=job.outbox_id and delivered_at is null;
  end if;
  return true;
end;
$$;

-- Continue to use the existing email queue for urgent and locked events. Optional non-urgent
-- events go to one daily email only when the recipient has opted into both email and a digest.
create or replace function private.queue_notification_email()
returns trigger language plpgsql security definer set search_path = '' as $$
declare recipient record;
begin
  select u.id,u.email,p.language,ev.category,ev.locked,s.timezone,s.digest_time into recipient
    from auth.users u join public.profiles p on p.id=u.id
    join public.notification_events ev on ev.event=new.event
    left join private.notification_delivery_schedules s on s.user_id=u.id
    where u.id=new.user_id and u.email is not null and u.email_confirmed_at is not null and u.deleted_at is null
      and private.email_notification_enabled(u.id,ev.category,ev.locked);
  if recipient.id is null then return new; end if;
  if recipient.digest_time is not null and not recipient.locked
    and recipient.category not in ('security','money','trades','support','admin') then
    insert into private.notification_digest_items(outbox_id,user_id,recipient,due_at)
      values(new.id,recipient.id,recipient.email,private.next_digest_at(now(),recipient.timezone,recipient.digest_time));
  else
    insert into private.notification_email_deliveries(outbox_id,recipient,language)
      values(new.id,recipient.email,recipient.language);
  end if;
  return new;
end;
$$;

create function public.claim_notification_digest(p_limit integer default 3)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare stamp timestamptz := now();
  account record;
  job record;
  token uuid;
  batch bigint;
  jobs jsonb := '[]'::jsonb;
begin
  if p_limit is null or p_limit not between 1 and 10 then
    raise exception 'Invalid digest batch size' using errcode='invalid_parameter_value';
  end if;
  if not pg_try_advisory_xact_lock(881005,3) then return jobs; end if;
  -- Recheck account, email and category at send time.
  update private.notification_digest_items i set skipped=true
    from public.notification_outbox o, public.notification_events e, auth.users u
    where i.batch_id is null and not i.skipped and i.due_at <= stamp and o.id=i.outbox_id and e.event=o.event
    and u.id=i.user_id and (u.deleted_at is not null or u.email_confirmed_at is null or u.email is distinct from i.recipient
      or not private.email_notification_enabled(i.user_id,e.category,e.locked)
      or not exists(select 1 from private.notification_delivery_schedules s where s.user_id=i.user_id and s.digest_time is not null));
  for account in select distinct i.user_id,i.recipient,p.language,
      date(stamp at time zone s.timezone) as local_day
    from private.notification_digest_items i join private.notification_delivery_schedules s on s.user_id=i.user_id
    join public.profiles p on p.id=i.user_id
    where i.batch_id is null and not i.skipped and i.due_at <= stamp and s.digest_time is not null
      and (stamp at time zone s.timezone)::time >= s.digest_time
      and not exists(select 1 from private.notification_digest_batches b
        where b.user_id=i.user_id and b.local_day=date(stamp at time zone s.timezone))
    order by i.user_id limit p_limit
  loop
    insert into private.notification_digest_batches(user_id,local_day,recipient,language,counts)
      values(account.user_id,account.local_day,account.recipient,account.language,'{}')
      on conflict(user_id,local_day) do nothing returning id into batch;
    if batch is null then continue; end if;
    update private.notification_digest_items set batch_id=batch
      where user_id=account.user_id and recipient=account.recipient and batch_id is null and not skipped and due_at <= stamp;
    update private.notification_digest_batches set counts=(select jsonb_object_agg(category,n) from (
      select e.category,count(*) as n from private.notification_digest_items i
      join public.notification_outbox o on o.id=i.outbox_id join public.notification_events e on e.event=o.event
      where i.batch_id=batch group by e.category) counts) where id=batch;
  end loop;
  for job in select b.*,u.email as current_email,u.email_confirmed_at,u.deleted_at,s.digest_time
    from private.notification_digest_batches b join auth.users u on u.id=b.user_id
    left join private.notification_delivery_schedules s on s.user_id=b.user_id
    where b.status in ('queued','sending') and b.next_attempt_at <= stamp and (b.lease_until is null or b.lease_until<=stamp)
    order by b.next_attempt_at,b.id limit p_limit for update of b skip locked
  loop
    if job.deleted_at is not null or job.current_email is distinct from job.recipient
      or job.email_confirmed_at is null or job.digest_time is null or job.first_attempt_at <= stamp-interval '23 hours'
      or exists(select 1 from private.notification_digest_items i join public.notification_outbox o on o.id=i.outbox_id
        join public.notification_events e on e.event=o.event where i.batch_id=job.id
          and not private.email_notification_enabled(job.user_id,e.category,e.locked)) then
      update private.notification_digest_batches set status='skipped',lease_token=null,lease_until=null where id=job.id;
      continue;
    end if;
    token := gen_random_uuid();
    update private.notification_digest_batches set status='sending',attempts=attempts+1,
      first_attempt_at=coalesce(first_attempt_at,stamp),lease_token=token,lease_until=stamp+interval '2 minutes'
      where id=job.id;
    jobs := jobs || jsonb_build_array(jsonb_build_object('id',job.id::text,'token',token,'recipient',job.recipient,
      'language',job.language,'counts',job.counts,'localDay',job.local_day));
  end loop;
  return jobs;
end;
$$;

create function public.finish_notification_digest(p_id text,p_token uuid,p_result text,p_provider_id text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare batch bigint;
begin
  if p_id is null or p_id !~ '^[0-9]{1,18}$' or p_result is null or p_result not in ('sent','retry','failed')
    or (p_result='sent' and (p_provider_id is null or length(p_provider_id) not between 1 and 100)) then
    raise exception 'Invalid digest result' using errcode='invalid_parameter_value';
  end if;
  update private.notification_digest_batches b set status=case when p_result='retry' then 'queued' else p_result end,
    next_attempt_at=now()+least(30,(2^least(b.attempts-1,5))::integer)*interval '1 minute',
    lease_token=null,lease_until=null,sent_at=case when p_result='sent' then now() end,provider_id=p_provider_id
    where id=p_id::bigint and status='sending' and lease_token=p_token returning id into batch;
  if batch is null then return false; end if;
  if p_result='sent' then
    update public.notification_outbox o set delivered_at=now() from private.notification_digest_items i
      where i.batch_id=batch and i.outbox_id=o.id and o.delivered_at is null;
  end if;
  return true;
end;
$$;

create function private.run_notification_push()
returns void language plpgsql security definer set search_path = '' as $$
declare url text;
  token text;
begin
  begin
    execute 'select decrypted_secret from vault.decrypted_secrets where name=$1' into url using 'notification_push_url';
    execute 'select decrypted_secret from vault.decrypted_secrets where name=$1' into token using 'notification_push_token';
  exception when undefined_table or invalid_schema_name then return;
  end;
  if url is null or token is null then return; end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 55000)'
    using url,jsonb_build_object('content-type','application/json','x-notification-token',token),'{}'::jsonb;
end;
$$;

revoke all on function private.valid_push_endpoint(text),private.my_push_session(),
  private.push_notification_enabled(uuid,text,boolean),private.next_digest_at(timestamptz,text,time),
  private.push_in_quiet_hours(uuid,timestamptz),private.queue_notification_push(),private.run_notification_push()
  from public,anon,authenticated,service_role;
revoke all on function public.register_my_push_subscription(text,text,text),public.has_my_push_subscription(text),
  public.remove_my_push_subscription(text),public.get_my_delivery_schedule(),
  public.set_my_delivery_schedule(text,text,text,text),public.claim_notification_push(integer),
  public.finish_notification_push(text,uuid,text),public.claim_notification_digest(integer),
  public.finish_notification_digest(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.register_my_push_subscription(text,text,text),public.has_my_push_subscription(text),
  public.remove_my_push_subscription(text),public.get_my_delivery_schedule(),
  public.set_my_delivery_schedule(text,text,text,text) to authenticated;
grant execute on function public.claim_notification_push(integer),public.finish_notification_push(text,uuid,text),
  public.claim_notification_digest(integer),public.finish_notification_digest(text,uuid,text,text) to service_role;

do $$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') and exists(select 1 from pg_extension where extname='pg_net') then
    perform cron.schedule('notification-push','* * * * *','select private.run_notification_push()');
  end if;
end;
$$;

