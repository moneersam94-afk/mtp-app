-- The SIWE gateway verifies the exact signed challenge and consumes it atomically.
-- There is one verified wallet per Auth account. Native Web3 identities stay disabled.
create table private.web3_wallets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  address text not null unique check (address ~ '^0x[0-9a-f]{40}$'),
  verified_at timestamptz not null default now()
);
create table private.web3_challenges (
  nonce text primary key check (nonce ~ '^[0-9a-f]{32}$'),
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  message text not null,
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  user_id uuid references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);
create index on private.web3_challenges (expires_at);
create table private.web3_sessions (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  address text not null
);
create index on private.web3_sessions (user_id);
alter table private.web3_wallets enable row level security;
alter table private.web3_challenges enable row level security;
alter table private.web3_sessions enable row level security;
revoke all on private.web3_wallets, private.web3_challenges, private.web3_sessions
  from public, anon, authenticated, service_role;


-- Auth refresh tokens are revoked by deleting wallet-origin Auth sessions.
-- Keep a short record of revoked session IDs so an already-issued JWT cannot
-- invoke a financial RPC while it waits for its normal expiration.
create table private.web3_revoked_sessions (
  session_id uuid primary key,
  revoked_at timestamptz not null default now()
);
alter table private.web3_revoked_sessions enable row level security;
revoke all on private.web3_revoked_sessions from public, anon, authenticated, service_role;

create function private.revoke_web3_sessions(p_user uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.web3_revoked_sessions(session_id)
  select w.session_id from private.web3_sessions w where w.user_id = p_user
  on conflict (session_id) do nothing;
  delete from auth.sessions s where s.id in (
    select w.session_id from private.web3_sessions w where w.user_id = p_user
  );
  delete from private.web3_revoked_sessions where revoked_at < now() - interval '1 day';
end;
$$;
revoke all on function private.revoke_web3_sessions(uuid) from public, anon, authenticated, service_role;

create or replace function private.require_user()
returns uuid language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or exists (
    select 1 from private.web3_revoked_sessions r where r.session_id::text = auth.jwt()->>'session_id'
  ) then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  return auth.uid();
end;
$$;

-- A signed-in verified wallet account still chooses a username. Its verified
-- email OTP remains a fallback, and a password can be added in security settings.
create or replace function public.get_my_account_setup()
returns table (username text, needs_password boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare me uuid := private.require_user();
begin
  return query select p.username,
    coalesce(u.encrypted_password, '') = ''
      and exists (select 1 from auth.identities i where i.user_id = me and i.provider = 'email')
      and not exists (select 1 from private.web3_wallets w where w.user_id = me)
  from auth.users u left join public.profiles p on p.id = u.id where u.id = me;
end;
$$;

create function public.get_my_web3_wallet()
returns table (address text, verified_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select w.address, w.verified_at from private.web3_wallets w where w.user_id = private.require_user()
$$;

-- Fresh independent authentication, even if a session was originally issued
-- by this gateway. An account with TOTP must use its existing fresh-code rule.
create function public.authorize_web3_change()
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  me uuid := private.require_user();
  session uuid := (auth.jwt()->>'session_id')::uuid;
begin
  if not exists (select 1 from auth.users u where u.id = me
      and nullif(u.email, '') is not null and u.email_confirmed_at is not null and u.deleted_at is null)
    or not exists (select 1 from auth.sessions s where s.id = session and s.user_id = me)
  then
    raise exception 'A verified email and active session are required' using errcode = '42501';
  end if;
  if exists (select 1 from auth.mfa_factors f where f.user_id = me and f.status = 'verified') then
    return private.require_fresh_code();
  end if;
  if exists (select 1 from private.web3_sessions s where s.session_id = session)
    or not exists (
      select 1 from pg_catalog.jsonb_array_elements(coalesce(auth.jwt()->'amr', '[]'::jsonb)) a
      where a->>'method' in ('otp','password','oauth')
        and (a->>'timestamp')::bigint between
          extract(epoch from now())::bigint - 300 and extract(epoch from now())::bigint + 60
    )
  then
    raise exception 'Sign in again using an independent method' using errcode = '42501';
  end if;
  return me;
end;
$$;

create function public.issue_web3_challenge(
  p_nonce text, p_secret_hash text, p_message text, p_address text, p_user uuid
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  delete from private.web3_challenges where expires_at <= now();
  insert into private.web3_challenges(nonce, secret_hash, message, address, user_id, expires_at)
  values (p_nonce, p_secret_hash, p_message, p_address, p_user, now() + interval '5 minutes');
end;
$$;

create function public.read_web3_challenge(p_nonce text, p_secret_hash text, p_user uuid)
returns table (message text, address text)
language sql stable security definer set search_path = ''
as $$
  select c.message, c.address from private.web3_challenges c
  where c.nonce = p_nonce and c.secret_hash = p_secret_hash
    and c.user_id is not distinct from p_user and c.expires_at > now()
$$;

create function public.consume_web3_challenge(p_nonce text, p_secret_hash text, p_user uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  challenge private.web3_challenges;
  linked private.web3_wallets;
  email text;
begin
  delete from private.web3_challenges c
  where c.nonce = p_nonce and c.secret_hash = p_secret_hash
    and c.user_id is not distinct from p_user and c.expires_at > now()
  returning * into challenge;
  if not found then return jsonb_build_object('status','expired'); end if;
  if exists (select 1 from auth.identities i where i.provider = 'web3'
      and lower(i.identity_data->>'address') = challenge.address) then
    return jsonb_build_object('status','collision');
  end if;
  if p_user is null then
    select * into linked from private.web3_wallets w where w.address = challenge.address;
    if not found then return jsonb_build_object('status','unlinked'); end if;
    select u.email into email from auth.users u where u.id = linked.user_id
      and u.email_confirmed_at is not null and u.deleted_at is null
      and nullif(u.email,'') is not null and (u.banned_until is null or u.banned_until <= now());
    if not found then return jsonb_build_object('status','unavailable'); end if;
    return jsonb_build_object('status','login','user_id',linked.user_id,'email',email,'address',linked.address);
  end if;
  perform 1 from public.profiles where id = p_user for update;
  if not found then return jsonb_build_object('status','unavailable'); end if;
  perform 1 from auth.users u where u.id = p_user and u.email_confirmed_at is not null
    and u.deleted_at is null and nullif(u.email,'') is not null;
  if not found then return jsonb_build_object('status','unavailable'); end if;
  select * into linked from private.web3_wallets w where w.user_id = p_user;
  if linked.address = challenge.address then return jsonb_build_object('status','linked'); end if;
  begin
    insert into private.web3_wallets(user_id,address) values (p_user,challenge.address)
    on conflict (user_id) do update set address = excluded.address, verified_at = now();
  exception when unique_violation then
    return jsonb_build_object('status','collision');
  end;
  perform private.revoke_web3_sessions(p_user);
  perform private.notify_security(p_user, case when linked.user_id is null then 'security.wallet_linked' else 'security.wallet_changed' end);
  return jsonb_build_object('status','linked');
end;
$$;

create function public.remove_web3_wallet()
returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := public.authorize_web3_change();
begin
  perform 1 from public.profiles where id = me for update;
  delete from private.web3_wallets where user_id = me;
  if found then perform private.notify_security(me, 'security.wallet_unlinked'); end if;
  perform private.revoke_web3_sessions(me);
end;
$$;

create function public.record_web3_session(p_user uuid, p_address text, p_session uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.profiles where id = p_user for update;
  if not exists (select 1 from private.web3_wallets w where w.user_id = p_user and w.address = p_address)
    or not exists (select 1 from auth.sessions s where s.id = p_session and s.user_id = p_user)
  then return false; end if;
  insert into private.web3_sessions(session_id,user_id,address) values (p_session,p_user,p_address);
  return true;
end;
$$;

-- Only an approved withdrawal destination matching this user's verified wallet
-- is exempt. A withdrawal's saved amount/fee/address are never changed.
create function private.effective_withdrawal_fee(p_user uuid, p_address text)
returns numeric
language sql stable security definer set search_path = ''
as $$
  select case when exists (
    select 1 from private.web3_wallets w where w.user_id = p_user and w.address = lower(p_address)
  ) then 0::numeric else private.setting_numeric('withdrawals.fee') end
$$;

create function public.get_my_web3_deposit_minimum()
returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_user();
  perform private.require_feature('deposits');
  return private.setting_numeric('deposits.min_amount')::text;
end;
$$;

revoke all on function public.get_my_web3_wallet(), public.authorize_web3_change(),
  public.remove_web3_wallet(), public.get_my_web3_deposit_minimum() from public, anon, authenticated, service_role;
grant execute on function public.get_my_web3_wallet(), public.authorize_web3_change(),
  public.remove_web3_wallet(), public.get_my_web3_deposit_minimum() to authenticated;
revoke all on function public.issue_web3_challenge(text,text,text,text,uuid),
  public.read_web3_challenge(text,text,uuid), public.consume_web3_challenge(text,text,uuid),
  public.record_web3_session(uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.issue_web3_challenge(text,text,text,text,uuid),
  public.read_web3_challenge(text,text,uuid), public.consume_web3_challenge(text,text,uuid),
  public.record_web3_session(uuid,text,uuid) to service_role;
revoke all on function private.effective_withdrawal_fee(uuid,text) from public, anon, authenticated, service_role;


create or replace function public.preview_withdrawal(p_amount text)
returns table (amount text, fee_percent text, fee text, net text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  value numeric(20, 6);
  percent numeric;
  cut numeric(20, 6);
begin
  perform private.require_user();
  value := private.parse_positive(p_amount, 'The amount', 6);
  percent := private.effective_withdrawal_fee(auth.uid(), (select a.address from public.withdrawal_addresses a where a.user_id = auth.uid() and a.status = 'approved'));
  cut := private.withdrawal_fee(value, percent);
  return query select value::text, percent::text, cut::text, (value - cut)::numeric(20, 6)::text;
end;
$$;

create or replace function public.request_withdrawal(p_amount text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_fresh_code();
  seen public.withdrawals;
  value numeric(20, 6);
  target public.withdrawal_addresses;
  percent numeric;
  fee numeric(20, 6);
  limits record;
  today record;
  available numeric;
  hold bigint;
  new_id bigint;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.withdrawals w where w.request_id = p_request_id;
  if found then
    if seen.user_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return seen.id;
  end if;

  perform private.require_feature('withdrawals');
  value := private.parse_positive(p_amount, 'The amount', 6);
  perform 1 from public.profiles where id = me for update;
  perform private.expire_email_requests();

  if private.setting_boolean('withdrawals.paused') then
    raise exception 'Withdrawals are paused for now' using errcode = 'PT503', hint = 'paused';
  end if;
  if exists (select 1 from public.withdrawal_user_controls c where c.user_id = me and c.paused) then
    raise exception 'Withdrawals from your account are paused. Contact support.'
      using errcode = 'PT503', hint = 'user_paused';
  end if;
  if not private.kyc_approved(me) then
    raise exception 'Verify your identity before your first withdrawal' using errcode = 'PT409', hint = 'kyc';
  end if;

  select * into target from public.withdrawal_addresses a where a.user_id = me and a.status = 'approved';
  if not found then
    raise exception 'Set a withdrawal address first' using errcode = 'PT409', hint = 'no_address';
  end if;
  if target.frozen_until > pg_catalog.now() then
    raise exception 'Withdrawals are frozen until % after the address change', target.frozen_until
      using errcode = 'PT409', hint = 'frozen';
  end if;
  perform private.check_address_allowed(target.address);
  perform private.check_request_rate(me);

  if value < private.setting_numeric('withdrawals.min_amount') then
    raise exception 'The smallest withdrawal is % USDT', private.setting_numeric('withdrawals.min_amount')
      using errcode = 'invalid_parameter_value', hint = 'below_min';
  end if;
  select * into limits from private.withdrawal_daily_limits(me);
  select * into today from private.withdrawn_today(me);
  if limits.count_limit is not null and today.requests + 1 > limits.count_limit then
    raise exception 'No withdrawals left today' using errcode = 'PT409', hint = 'daily_count';
  end if;
  if limits.amount_limit is not null and today.amount + value > limits.amount_limit then
    raise exception 'The most you can still withdraw today is %', greatest(limits.amount_limit - today.amount, 0)
      using errcode = 'PT409', hint = 'daily_amount';
  end if;
  available := private.available_balance(me);
  if value > available then
    raise exception 'The amount is more than your available balance' using errcode = 'PT409', hint = 'balance';
  end if;

  percent := private.effective_withdrawal_fee(me, target.address);
  fee := private.withdrawal_fee(value, percent);
  if fee >= value then
    raise exception 'The fee would take the whole amount' using errcode = 'invalid_parameter_value', hint = 'below_min';
  end if;

  -- The id first, so the hold names the withdrawal it belongs to.
  new_id := pg_catalog.nextval(pg_catalog.pg_get_serial_sequence('public.withdrawals', 'id'));
  hold := private.post_transaction(
    'withdrawal_hold',
    'withdrawal-hold:' || p_request_id::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', me), 'amount', value::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_withdrawal', me), 'amount', (-value)::text)
    ),
    null, 'withdrawal', new_id::text
  );
  insert into public.withdrawals (id, user_id, address_id, address, amount, fee_percent, fee, net, request_id,
    hold_transaction_id)
  overriding system value
  values (new_id, me, target.id, target.address, value, percent, fee, value - fee, p_request_id, hold);
  perform private.new_email_challenge(me, 'withdrawal', new_id);
  return new_id;
end;
$$;

create or replace function public.get_my_withdrawal_limits()
returns table (
  open boolean,
  paused boolean,
  user_paused boolean,
  address_locked boolean,
  kyc_approved boolean,
  available text,
  min_amount text,
  fee_percent text,
  daily_amount_limit text,
  daily_amount_used text,
  daily_count_limit integer,
  daily_count_used integer,
  frozen_until timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  feature_open boolean := not exists (select private.missing_settings('withdrawals'));
  controls public.withdrawal_user_controls;
  limits record;
  today record;
begin
  select * into controls from public.withdrawal_user_controls c where c.user_id = me;
  if not feature_open then
    return query select false, false, coalesce(controls.paused, false), coalesce(controls.address_locked, false),
      private.kyc_approved(me), private.available_balance(me)::numeric(20, 6)::text,
      null::text, null::text, null::text, null::text, null::integer, null::integer, null::timestamptz;
    return;
  end if;
  select * into limits from private.withdrawal_daily_limits(me);
  select * into today from private.withdrawn_today(me);
  return query select true, private.setting_boolean('withdrawals.paused'),
    coalesce(controls.paused, false), coalesce(controls.address_locked, false),
    private.kyc_approved(me), private.available_balance(me)::numeric(20, 6)::text,
    private.setting_numeric('withdrawals.min_amount')::text,
    private.effective_withdrawal_fee(me, (select a.address from public.withdrawal_addresses a where a.user_id = me and a.status = 'approved'))::text,
    limits.amount_limit::numeric(20, 6)::text, today.amount::numeric(20, 6)::text,
    limits.count_limit, today.requests,
    (select a.frozen_until from public.withdrawal_addresses a
     where a.user_id = me and a.status = 'approved' and a.frozen_until > pg_catalog.now());
end;
$$;

-- Read-only status from the existing finalized chain watcher records.
create function public.get_my_web3_deposit_status(p_hash text)
returns text language sql stable security definer set search_path = ''
as $$
  select d.status from public.deposits d
  where d.user_id = auth.uid() and lower(d.tx_hash) = lower(p_hash)
  and p_hash ~ '^0x[0-9a-fA-F]{64}$'
  order by d.id desc limit 1
$$;
revoke all on function public.get_my_web3_deposit_status(text) from public, anon, authenticated, service_role;
grant execute on function public.get_my_web3_deposit_status(text) to authenticated;

-- The fee and destination shown in the review must still match at submission.
create function public.request_reviewed_withdrawal(p_amount text, p_request_id uuid, p_address text, p_fee_percent text)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := private.require_fresh_code();
  target text;
  seen public.withdrawals;
begin
  perform 1 from public.profiles where id = me for update;
  select * into seen from public.withdrawals w where w.request_id = p_request_id;
  if found then return public.request_withdrawal(p_amount,p_request_id); end if;
  select a.address into target from public.withdrawal_addresses a where a.user_id = me and a.status = 'approved';
  if target is distinct from p_address or private.effective_withdrawal_fee(me,target) is distinct from p_fee_percent::numeric then
    raise exception 'The destination or fee changed; review again' using errcode = 'PT409', hint = 'review_changed';
  end if;
  return public.request_withdrawal(p_amount,p_request_id);
end;
$$;
revoke all on function public.request_reviewed_withdrawal(text,uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.request_reviewed_withdrawal(text,uuid,text,text) to authenticated;

-- Security notices are emitted in the same transaction as link changes.
alter table public.notification_events disable trigger guard;
insert into public.notification_events(event,category,locked,in_app) values
  ('security.wallet_linked', 'security', true, true),
  ('security.wallet_changed', 'security', true, true),
  ('security.wallet_unlinked', 'security', true, true);
alter table public.notification_events enable trigger guard;

create function public.preview_reviewed_withdrawal(p_amount text)
returns table (amount text, fee_percent text, fee text, net text, address text)
language sql stable security definer set search_path = ''
as $$
  select p.amount,p.fee_percent,p.fee,p.net,a.address
  from public.preview_withdrawal(p_amount) p
  join public.withdrawal_addresses a on a.user_id = auth.uid() and a.status = 'approved'
$$;
revoke all on function public.preview_reviewed_withdrawal(text) from public, anon, authenticated, service_role;
grant execute on function public.preview_reviewed_withdrawal(text) to authenticated;
