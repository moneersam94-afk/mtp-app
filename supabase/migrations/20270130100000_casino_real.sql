-- Step 5c-5a: the casino with real money (docs/rules/casino.md §5, §6, §7, §9). Built closed:
-- nothing takes a real bet until the owner fills every value, publishes the casino's risk text,
-- funds the reserve and turns the master switch on. The owner decided on 2026-12-22, after the
-- lawyer's approval, to build it now behind that switch (decision D1, updated).
--
-- 1. Ledger. Two new accounts: `casino` per user (a liability, never below zero), the money a
--    person moved into the casino; and `casino_reserve` for the platform (equity, never below zero,
--    decision D5), separate from `house_reserve` (D4). Winners are paid from casino_reserve only.
-- 2. Moving money. available -> casino needs the casino open, the person eligible and within their
--    own transfer limits. casino -> available always works: locked, excluded, paused, switched off.
--    A withdrawal then follows the normal withdrawal rules (KYC, two-factor code, fee).
-- 3. A real bet. In one database transaction: the reserve is locked first (every bet is settled
--    one after another against it), then the person's casino balance. The bet is refused unless
--    the casino and the game are open, the person is eligible and within the session rules, the
--    amount is at least C5 and within their casino balance, within the platform's daily caps (V2,
--    V3) and the person's own loss limits, and its largest possible payout is at most C4 percent of
--    the reserve and at most the reserve (§5.4: the reserve never goes below zero). Then the draw,
--    the round, and one ledger transaction with the net result (none when a Wheel segment pays
--    exactly 1x, since a ledger entry is never zero).
-- 4. The reserve watch (C7, C8). After each round: the drop is the house's loss on rounds since the
--    start of the UTC day (or since the owner last resumed today), over the reserve before those
--    rounds. Funding and withdrawals do not count. At C7 the casino admins are alerted once; at C8
--    real bets pause until the owner reviews and resumes.
-- 5. Eligibility (§6): approved KYC, the age from the KYC birth date at least casino.real_age_min,
--    the KYC country of residence on casino.real_allowed_countries (and the country of connection
--    too, when the request carries one), the latest casino risk text accepted, not suspended, no
--    break or self-exclusion in force.
-- 6. The person's own money limits (§7.1): transfers in and net loss, per UTC day, week (from
--    Monday) and month. Tightening is immediate; loosening waits casino.limit_raise_wait (V7).
-- 7. Nothing here gives a referral share, counts toward a level or a challenge, or uses the
--    marketing budget (D7). Demo and real stay apart: real rounds have their own table.

-- 1. Ledger ----------------------------------------------------------------------------------

alter table public.ledger_accounts drop constraint ledger_accounts_chart;
alter table public.ledger_accounts add constraint ledger_accounts_chart check (
  case
    when code in ('available', 'in_trades', 'pending_withdrawal', 'pending_rewards', 'in_positions', 'casino')
      then owner_id is not null and kind = 'liability' and non_negative
    when code = 'platform_revenue' then owner_id is null and kind = 'revenue' and not non_negative
    when code = 'marketing_budget' then owner_id is null and kind = 'equity' and non_negative
    when code = 'owner_capital' then owner_id is null and kind = 'equity' and not non_negative
    when code = 'house_reserve' then owner_id is null and kind = 'equity' and not non_negative
    when code = 'casino_reserve' then owner_id is null and kind = 'equity' and non_negative
    when code = 'rounding' then owner_id is null and kind = 'equity' and not non_negative
    when code = 'gateway_fees' then owner_id is null and kind = 'expense' and not non_negative
    when code = 'correction_losses' then owner_id is null and kind = 'expense' and not non_negative
    when code = 'pending_deposits' then owner_id is null and kind = 'liability' and non_negative
    when code in ('trading_account', 'payout_wallet') or code ~ '^custody:[a-z][a-z0-9_]*$'
      then owner_id is null and kind = 'asset' and not non_negative
    else false
  end
);

insert into public.ledger_accounts (code, kind, non_negative) values ('casino_reserve', 'equity', true);

-- Every account now gets six balances when its profile is created.
create or replace function private.create_user_ledger_accounts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.ledger_accounts (code, owner_id, kind, non_negative)
  select code, new.id, 'liability', true
  from unnest(array['available', 'in_trades', 'pending_withdrawal', 'pending_rewards', 'in_positions', 'casino']) as code;
  return null;
end;
$$;

insert into public.ledger_accounts (code, owner_id, kind, non_negative)
select 'casino', p.id, 'liability', true from public.profiles p;

alter table public.ledger_transaction_types drop constraint ledger_transaction_types_category;
alter table public.ledger_transaction_types add constraint ledger_transaction_types_category check (category in (
  'deposit', 'withdrawal', 'withdrawal_fee', 'trade', 'trade_result', 'performance_fee',
  'referral_reward_gen1', 'referral_reward_gen2', 'joining_reward', 'challenge_reward',
  'correction', 'platform', 'position', 'position_result', 'house',
  'casino_transfer', 'casino_round', 'casino_reserve'
));

insert into public.ledger_transaction_types (key, description, category) values
  ('casino_transfer_in', 'A person moves money from available into their casino balance.', 'casino_transfer'),
  ('casino_transfer_out', 'A person moves money from their casino balance back to available.', 'casino_transfer'),
  ('casino_round', 'The net result of one real casino round, between the person and the casino reserve.', 'casino_round'),
  ('casino_funding', 'Owner capital set aside in the casino reserve.', 'casino_reserve'),
  ('casino_defunding', 'Casino reserve returned to owner capital.', 'casino_reserve');

-- Bets and the reserve watch read today's round transactions.
create index ledger_transactions_type_created on public.ledger_transactions (type, created_at);

-- The caller's balances now include the casino, and so does the total.
drop function public.get_my_balances();
create function public.get_my_balances()
returns table (
  available text,
  in_trades text,
  in_positions text,
  casino text,
  pending_withdrawal text,
  pending_rewards text,
  total text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  return query
  select
    b.available::text, b.in_trades::text, b.in_positions::text, b.casino::text, b.pending_withdrawal::text,
    b.pending_rewards::text,
    (b.available + b.in_trades + b.in_positions + b.casino + b.pending_withdrawal)::numeric(20, 6)::text
  from (
    select
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'available'), 0)::numeric(20, 6) as available,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'in_trades'), 0)::numeric(20, 6) as in_trades,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'in_positions'), 0)::numeric(20, 6) as in_positions,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'casino'), 0)::numeric(20, 6) as casino,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'pending_withdrawal'), 0)::numeric(20, 6) as pending_withdrawal,
      coalesce(pg_catalog.max(a.balance) filter (where a.code = 'pending_rewards'), 0)::numeric(20, 6) as pending_rewards
    from public.ledger_accounts a
    where a.owner_id = me
  ) b;
end;
$$;

-- The daily segregation check counts the casino balances among what is owed to users (§5.7).
create or replace function private.house_daily_check()
returns public.house_daily_checks
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (pg_catalog.now() at time zone 'UTC')::date;
  done public.house_daily_checks;
  found_problems text[] := '{}'::text[];
  unrealised numeric := private.house_unrealised();
  reserve numeric;
  assets numeric;
  owed numeric;
begin
  select * into done from public.house_daily_checks c where c.day = today;
  if found then
    return done;
  end if;
  select coalesce(a.balance, 0) into reserve from public.ledger_accounts a
  where a.id = private.ledger_account('house_reserve');
  select coalesce(pg_catalog.sum(a.balance), 0) into assets from public.ledger_accounts a where a.kind = 'asset';
  select coalesce(pg_catalog.sum(a.balance), 0) into owed from public.ledger_accounts a
  where a.owner_id is not null
    and a.code in ('available', 'in_trades', 'in_positions', 'casino', 'pending_withdrawal', 'pending_rewards');

  if unrealised > reserve then
    found_problems := pg_catalog.array_append(found_problems, 'unrealised');
  end if;
  if reserve < 0 then
    found_problems := pg_catalog.array_append(found_problems, 'reserve_negative');
  end if;
  if assets < owed then
    found_problems := pg_catalog.array_append(found_problems, 'segregation');
  end if;

  insert into public.house_daily_checks (day, unrealised, reserve, assets, user_balances, problems)
  values (today, unrealised, reserve, assets, owed, found_problems)
  returning * into done;

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select a, 'admin.house_check', pg_catalog.jsonb_build_object('problem', p, 'day', today),
    'admin.house_check:' || today || ':' || p || ':' || a
  from private.house_admins() a, pg_catalog.unnest(found_problems) p
  on conflict (dedupe_key) do nothing;
  return done;
end;
$$;

-- 2. Settings --------------------------------------------------------------------------------

-- Real money has its own minimum age and allowed countries, from the lawyer (L3, L2). Both start
-- empty, so real money stays closed until the owner enters them.
insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('casino.real_age_min', 'casino', 'integer', 'count', 1, 120, false, false,
    '[L3] The minimum age to play the casino with real money, from the date of birth in the approved KYC.'),
  ('casino.real_allowed_countries', 'casino', 'country_list', null, null, null, false, false,
    '[L2] The countries of residence (approved KYC) where the real-money casino is offered. A known country of connection must be on it too.');

insert into public.feature_requirements (feature, setting_key) values
  ('casino_real', 'casino.real_age_min'),
  ('casino_real', 'casino.real_allowed_countries');

-- 3. State and the owner's switches ----------------------------------------------------------

alter table public.casino_state
  -- Real money: off until the owner turns it on.
  add column real_on boolean not null default false,
  -- Set by the reserve watch at C8; cleared only by the owner.
  add column real_paused_at timestamptz,
  -- The last time the owner resumed after a pause: the drop is measured again from then.
  add column real_resumed_at timestamptz;

alter table public.casino_actions drop constraint casino_actions_action_check;
alter table public.casino_actions add constraint casino_actions_action_check
  check (action in ('kill_on', 'kill_off', 'game_on', 'game_off', 'wheel_add', 'wheel_on', 'wheel_off',
                    'real_on', 'real_off', 'real_paused', 'real_resume', 'reserve_funded', 'reserve_withdrawn',
                    'disclosure_published'));

-- The risk text of the real-money casino (the lawyer's text, L5), in both languages. Never changed.
create table public.casino_disclosures (
  version integer primary key check (version >= 1),
  body_ar text not null check (pg_catalog.char_length(pg_catalog.btrim(body_ar)) between 20 and 20000),
  body_en text not null check (pg_catalog.char_length(pg_catalog.btrim(body_en)) between 20 and 20000),
  published_by uuid not null references auth.users (id),
  published_at timestamptz not null default pg_catalog.now(),
  request_id uuid not null unique
);
alter table public.casino_disclosures enable row level security;

create table public.casino_acknowledgements (
  user_id uuid not null references public.profiles (id),
  version integer not null references public.casino_disclosures (version),
  accepted_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, version)
);
alter table public.casino_acknowledgements enable row level security;

create trigger append_only before update or delete on public.casino_disclosures
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_disclosures
  for each statement execute function private.casino_demo_append_only();
create trigger append_only before update or delete on public.casino_acknowledgements
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_acknowledgements
  for each statement execute function private.casino_demo_append_only();

-- The people who hold casino.manage: they get the reserve alerts.
create function private.casino_admins()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct ur.user_id
  from public.user_roles ur
  join public.role_permissions rp on rp.role_key = ur.role_key
  join public.roles r on r.key = ur.role_key and r.is_active
  where rp.permission_key = 'casino.manage'
$$;

-- Raises unless the caller holds the active owner role.
create function private.casino_owner_check()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.user_roles ur
    join public.roles r on r.key = ur.role_key and r.is_active
    where ur.user_id = auth.uid() and ur.role_key = 'owner'
  ) then
    raise exception 'Only the owner can do this' using errcode = 'insufficient_privilege', hint = 'owner_only';
  end if;
end;
$$;

-- What still keeps real money from being switched on. Empty means ready.
create function private.casino_real_missing()
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query select 'setting:' || s from private.missing_settings('casino_real') s;
  if not exists (select 1 from public.casino_disclosures) then
    return query select 'disclosure'::text;
  end if;
  if (select a.balance from public.ledger_accounts a where a.id = private.ledger_account('casino_reserve')) <= 0 then
    return query select 'reserve'::text;
  end if;
end;
$$;

-- Why real bets are not taken now (for one game, or for the casino as a whole when p_game is
-- null), or null when they are.
create function private.casino_real_closed_reason(p_game text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  state public.casino_state;
begin
  select * into state from public.casino_state s where s.id;
  if not state.real_on or pg_catalog.cardinality(array(select private.missing_settings('casino_real'))) > 0 then
    return 'real_off';
  end if;
  if state.real_paused_at is not null then
    return 'paused';
  end if;
  if state.kill_on or coalesce((private.setting_value('risk.kill_switch') #>> '{}')::boolean, false) then
    return 'kill';
  end if;
  if p_game is not null and not private.casino_game_open(p_game) then
    return 'game_closed';
  end if;
  return null;
end;
$$;

-- Turns real money on or off. The owner alone, with a fresh two-factor code and a reason. On
-- needs every value, a published risk text and a funded reserve.
create function public.admin_set_casino_real(p_on boolean, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  missing text[];
begin
  perform private.casino_admin_check(p_reason, p_request_id);
  perform private.casino_owner_check();
  if p_on is null then
    raise exception 'On or off is required' using errcode = 'invalid_parameter_value';
  end if;

  perform 1 from public.casino_state s where s.id for update;
  if not private.casino_record(case when p_on then 'real_on' else 'real_off' end, null, '{}', p_reason, p_request_id)
  then
    return;
  end if;

  if p_on then
    missing := array(select private.casino_real_missing());
    if pg_catalog.cardinality(missing) > 0 then
      raise exception 'Real money cannot be switched on yet'
        using errcode = 'PT503', hint = 'missing',
          detail = 'Missing: ' || pg_catalog.array_to_string(missing, ', ');
    end if;
  end if;

  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  update public.casino_state s set real_on = p_on, updated_at = pg_catalog.now() where s.id;
end;
$$;

-- Lifts the automatic pause (C8) after the owner's review. The drop is measured again from now.
create function public.admin_resume_casino_real(p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.casino_admin_check(p_reason, p_request_id);
  perform private.casino_owner_check();

  perform 1 from public.casino_state s where s.id for update;
  if not private.casino_record('real_resume', null, '{}', p_reason, p_request_id) then
    return;
  end if;
  if (select s.real_paused_at from public.casino_state s where s.id) is null then
    raise exception 'Real bets are not paused' using errcode = 'PT409', hint = 'not_paused';
  end if;

  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  update public.casino_state s
  set real_paused_at = null, real_resumed_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where s.id;
end;
$$;

-- Moves owner capital into the casino reserve. Recorded with its reason and an audit entry; the
-- same request id funds once.
create function public.admin_fund_casino_reserve(p_amount text, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  amount numeric(20, 6);
  posted bigint;
begin
  perform private.casino_admin_check(p_reason, p_request_id);
  amount := private.parse_positive(p_amount, 'The amount', 6);

  posted := private.post_transaction('casino_funding', 'casino-funding:' || p_request_id::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('owner_capital'), 'amount', amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('casino_reserve'), 'amount', (-amount)::text)),
    p_reason, 'casino_funding', p_request_id::text);

  if private.casino_record('reserve_funded', null,
    pg_catalog.jsonb_build_object('amount', amount::text, 'transaction_id', posted), p_reason, p_request_id)
  then
    perform private.audit('casino.reserve_funded', 'ledger_transaction', posted::text, null,
      pg_catalog.jsonb_build_object('amount', amount::text), p_reason);
  end if;
  return posted;
end;
$$;

-- Returns part of the casino reserve to owner capital. Bets settle at once, so no money is ever
-- held for a bet in play; the reserve can never go below zero (the ledger refuses), and every bet
-- after this is checked against what is left (C4).
create function public.admin_withdraw_casino_reserve(p_amount text, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  amount numeric(20, 6);
  reserve numeric;
  posted bigint;
  key text := 'casino-defunding:' || p_request_id::text;
  entries jsonb;
begin
  perform private.casino_admin_check(p_reason, p_request_id);
  amount := private.parse_positive(p_amount, 'The amount', 6);
  entries := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account', private.ledger_account('casino_reserve'), 'amount', amount::text),
    pg_catalog.jsonb_build_object('account', private.ledger_account('owner_capital'), 'amount', (-amount)::text));

  if not exists (select 1 from public.ledger_transactions t where t.idempotency_key = key) then
    select a.balance into reserve from public.ledger_accounts a
    where a.id = private.ledger_account('casino_reserve') for update;
    if amount > reserve then
      raise exception 'The casino reserve holds %', reserve
        using errcode = 'invalid_parameter_value', hint = 'not_enough_reserve';
    end if;
  end if;
  posted := private.post_transaction('casino_defunding', key, entries, p_reason, 'casino_defunding',
    p_request_id::text);

  if private.casino_record('reserve_withdrawn', null,
    pg_catalog.jsonb_build_object('amount', amount::text, 'transaction_id', posted), p_reason, p_request_id)
  then
    perform private.audit('casino.reserve_withdrawn', 'ledger_transaction', posted::text, null,
      pg_catalog.jsonb_build_object('amount', amount::text), p_reason);
  end if;
  return posted;
end;
$$;

-- Publishes a new version of the casino's risk text. People accept the latest before playing.
create function public.admin_publish_casino_disclosure(p_body_ar text, p_body_en text, p_reason text, p_request_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_version integer;
  done integer;
begin
  perform private.casino_admin_check(p_reason, p_request_id);
  select d.version into done from public.casino_disclosures d where d.request_id = p_request_id;
  if found then
    return done;
  end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body_ar, ''))) not between 20 and 20000
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body_en, ''))) not between 20 and 20000
  then
    raise exception 'Each text needs 20 to 20000 characters, in Arabic and in English'
      using errcode = 'invalid_parameter_value', hint = 'bad_text';
  end if;
  lock table public.casino_disclosures in exclusive mode;
  select coalesce(pg_catalog.max(d.version), 0) + 1 into next_version from public.casino_disclosures d;
  if not private.casino_record('disclosure_published', null,
    pg_catalog.jsonb_build_object('version', next_version), p_reason, p_request_id)
  then
    raise exception 'This request id was already used for something else' using errcode = 'PT409';
  end if;
  insert into public.casino_disclosures (version, body_ar, body_en, published_by, request_id)
  values (next_version, pg_catalog.btrim(p_body_ar), pg_catalog.btrim(p_body_en), auth.uid(), p_request_id);
  perform private.audit('casino.disclosure_published', 'casino_disclosure', next_version::text, null,
    pg_catalog.jsonb_build_object('version', next_version), p_reason);
  return next_version;
end;
$$;

-- The latest casino risk text and whether the caller accepted it.
create function public.get_casino_disclosure()
returns table (version integer, body_ar text, body_en text, published_at timestamptz, accepted_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  return query
  select d.version, d.body_ar, d.body_en, d.published_at,
    (select a.accepted_at from public.casino_acknowledgements a where a.user_id = me and a.version = d.version)
  from public.casino_disclosures d
  order by d.version desc
  limit 1;
end;
$$;

-- Accepts the latest casino risk text; accepting twice changes nothing.
create function public.accept_casino_disclosure(p_version integer)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  accepted timestamptz;
begin
  if p_version is null or p_version is distinct from (select pg_catalog.max(d.version) from public.casino_disclosures d) then
    raise exception 'Only the latest text can be accepted' using errcode = 'PT409', hint = 'not_latest';
  end if;
  insert into public.casino_acknowledgements (user_id, version) values (me, p_version)
  on conflict (user_id, version) do nothing;
  select a.accepted_at into accepted from public.casino_acknowledgements a
  where a.user_id = me and a.version = p_version;
  return accepted;
end;
$$;

-- 4. Eligibility -----------------------------------------------------------------------------

-- What keeps a person from real money now: kyc, country, age, acknowledgement, suspended, locked,
-- connection. Empty means they may play once the casino is open.
create function private.casino_real_blockers(p_user uuid)
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  identity public.kyc_submissions;
  allowed jsonb := private.setting_value('casino.real_allowed_countries');
  min_age integer;
  latest integer;
  conn_country text := private.request_country();
begin
  if private.setting_value('casino.real_age_min') is not null then
    min_age := private.setting_numeric('casino.real_age_min')::integer;
  end if;
  if not private.kyc_approved(p_user) then
    return query select 'kyc'::text;
  end if;
  select * into identity from public.kyc_submissions k
  where k.user_id = p_user and k.status = 'approved'
  order by k.reviewed_at desc, k.id desc
  limit 1;
  if identity.id is null or allowed is null or not (allowed ? identity.country) then
    return query select 'country'::text;
  end if;
  if identity.id is null or min_age is null
    or identity.birth_date + pg_catalog.make_interval(years => min_age) > (pg_catalog.now() at time zone 'UTC')::date
  then
    return query select 'age'::text;
  end if;
  select pg_catalog.max(d.version) into latest from public.casino_disclosures d;
  if latest is null
    or not exists (select 1 from public.casino_acknowledgements a where a.user_id = p_user and a.version = latest)
  then
    return query select 'acknowledgement'::text;
  end if;
  if private.is_suspended(p_user) then
    return query select 'suspended'::text;
  end if;
  if (private.casino_active_block(p_user)).id is not null then
    return query select 'locked'::text;
  end if;
  if conn_country <> '' and (allowed is null or not (allowed ? conn_country)) then
    return query select 'connection'::text;
  end if;
end;
$$;

-- 5. Sessions, shared by both spaces ---------------------------------------------------------

-- Opens or extends the person's session, and refuses a bet at the session limit or while a
-- reminder is due (rules §7.2). One session counts demo and real play together.
create function private.casino_session_step(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  cur_session public.casino_sessions;
  session_limit integer := (private.casino_limit(p_user, 'session_minutes')).minutes;
  reminder integer := (private.casino_limit(p_user, 'reminder_minutes')).minutes;
  gap interval := private.setting_duration('casino.session_gap');
begin
  select * into cur_session from public.casino_sessions s where s.user_id = p_user order by s.id desc limit 1 for update;
  if not found or cur_session.last_bet_at <= pg_catalog.now() - gap then
    insert into public.casino_sessions (user_id) values (p_user) returning * into cur_session;
  end if;
  if session_limit is not null and pg_catalog.now() >= cur_session.started_at + pg_catalog.make_interval(mins => session_limit) then
    raise exception 'Your session time limit is reached' using errcode = 'PT409', hint = 'session_limit';
  end if;
  if pg_catalog.now() >= cur_session.checked_at + pg_catalog.make_interval(mins => reminder) then
    raise exception 'Time for a reminder' using errcode = 'PT409', hint = 'reminder_due';
  end if;
  update public.casino_sessions s set last_bet_at = pg_catalog.now() where s.id = cur_session.id;
end;
$$;

-- The demo checks, unchanged in what they refuse; the session part is now shared.
create or replace function private.casino_demo_safety(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  block public.casino_blocks := private.casino_active_block(p_user);
  need_age integer;
begin
  if block.id is not null then
    raise exception 'The casino is locked for you until %', coalesce(block.ends_at::text, 'you reopen it')
      using errcode = 'PT409', hint = 'locked';
  end if;
  -- Read before the query: a setting inside a WHERE clause would be evaluated when it is planned.
  need_age := private.setting_numeric('casino.min_age');
  if not exists (select 1 from public.casino_age_confirmations a
                 where a.user_id = p_user and a.min_age >= need_age) then
    raise exception 'Confirm your age first' using errcode = 'PT409', hint = 'age_required';
  end if;
  if private.request_country() <> '' and private.setting_value('casino.demo_blocked_countries')
       ? private.request_country() then
    raise exception 'The casino is not offered in your country' using errcode = 'PT409', hint = 'country_blocked';
  end if;
  perform private.casino_session_step(p_user);
end;
$$;

-- 6. The person's money limits ---------------------------------------------------------------

alter table public.casino_limit_changes
  add column amount numeric(20, 6) check (amount > 0),
  drop constraint casino_limit_changes_kind_check,
  add constraint casino_limit_changes_kind_check check (kind in (
    'session_minutes', 'reminder_minutes',
    'transfer_day', 'transfer_week', 'transfer_month', 'loss_day', 'loss_week', 'loss_month')),
  -- A time limit holds minutes; a money limit holds an amount; null removes either.
  add constraint casino_limit_changes_shape check (
    case when kind in ('session_minutes', 'reminder_minutes') then amount is null else minutes is null end);

-- When the current UTC day, week (from Monday) or month began.
create function private.casino_period_start(p_period text)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select pg_catalog.date_trunc(p_period, pg_catalog.now() at time zone 'UTC') at time zone 'UTC'
$$;

-- The money limit in force now and the change still waiting, if any.
create function private.casino_money_limit(p_user uuid, p_kind text,
  out amount numeric, out pending_amount numeric, out pending_removal boolean, out pending_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_change public.casino_limit_changes;
  waiting public.casino_limit_changes;
begin
  select * into current_change from public.casino_limit_changes c
  where c.user_id = p_user and c.kind = p_kind and c.effective_at <= pg_catalog.now()
  order by c.id desc limit 1;
  if found then
    amount := current_change.amount;
  end if;
  select * into waiting from public.casino_limit_changes c
  where c.user_id = p_user and c.kind = p_kind and c.effective_at > pg_catalog.now()
    and c.id > coalesce(current_change.id, 0)
  order by c.id desc limit 1;
  if found then
    pending_amount := waiting.amount;
    pending_removal := waiting.amount is null;
    pending_at := waiting.effective_at;
  else
    pending_removal := false;
  end if;
end;
$$;

-- What the person moved into the casino since a time.
create function private.casino_transferred_in(p_user uuid, p_since timestamptz)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(-pg_catalog.sum(e.amount), 0)
  from public.ledger_transactions t
  join public.ledger_entries e on e.transaction_id = t.id
  where t.type = 'casino_transfer_in' and t.created_at >= p_since
    and e.account_id = private.ledger_account('casino', p_user)
$$;

-- Sets a money limit (a decimal string in USDT), or removes it (null). Tightening is immediate;
-- loosening waits V7. Returns when it takes effect.
create function public.set_my_casino_money_limit(p_kind text, p_amount text, p_request_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  new_amount numeric;
  now_amount numeric;
  starts timestamptz;
  earlier public.casino_limit_changes;
begin
  perform private.require_feature('casino_real');
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into earlier from public.casino_limit_changes c where c.request_id = p_request_id;
  if found then
    if earlier.user_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return earlier.effective_at;
  end if;
  if p_kind is null or p_kind not in ('transfer_day', 'transfer_week', 'transfer_month', 'loss_day', 'loss_week', 'loss_month') then
    raise exception 'Unknown limit' using errcode = 'invalid_parameter_value';
  end if;
  if p_amount is not null then
    new_amount := private.parse_positive(p_amount, 'The limit', 6);
  end if;

  now_amount := (private.casino_money_limit(me, p_kind)).amount;
  -- Loosening: a higher amount, or none where there was one.
  if (new_amount is null and now_amount is not null) or new_amount > now_amount then
    starts := pg_catalog.now() + private.setting_duration('casino.limit_raise_wait');
  else
    starts := pg_catalog.now();
  end if;
  insert into public.casino_limit_changes (user_id, kind, amount, effective_at, request_id)
  values (me, p_kind, new_amount, starts, p_request_id);
  return starts;
end;
$$;

-- The caller's money limits, each with what is used in the current period.
create function public.get_my_casino_money_limits()
returns table (kind text, amount text, pending_amount text, pending_removal boolean, pending_at timestamptz,
               used text, period_started_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  k text;
  period text;
  since timestamptz;
  lim record;
begin
  foreach k in array array['transfer_day', 'transfer_week', 'transfer_month', 'loss_day', 'loss_week', 'loss_month'] loop
    period := pg_catalog.split_part(k, '_', 2);
    since := private.casino_period_start(period);
    lim := private.casino_money_limit(me, k);
    kind := k;
    amount := lim.amount::text;
    pending_amount := lim.pending_amount::text;
    pending_removal := lim.pending_removal;
    pending_at := lim.pending_at;
    used := (case when k like 'transfer_%' then private.casino_transferred_in(me, since)
             else coalesce((select pg_catalog.sum(r.bet - r.payout) from public.casino_rounds r
                            where r.user_id = me and r.created_at >= since), 0) end)::numeric(20, 6)::text;
    period_started_at := since;
    return next;
  end loop;
end;
$$;

-- 7. Moving money ----------------------------------------------------------------------------

-- Moves money from available into the casino. Needs the casino open, the person eligible and
-- within their transfer limits. The same request id moves once.
create function public.transfer_to_casino(p_amount text, p_request_id uuid)
returns table (transaction_id bigint, casino text, available text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  amount numeric(20, 6);
  key text;
  entries jsonb;
  reason text;
  blockers text[];
  k text;
  lim numeric;
  since timestamptz;
  have numeric;
  posted bigint;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  amount := private.parse_positive(p_amount, 'The amount', 6);
  key := 'casino-in:' || me::text || ':' || p_request_id::text;
  entries := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account', private.ledger_account('available', me), 'amount', amount::text),
    pg_catalog.jsonb_build_object('account', private.ledger_account('casino', me), 'amount', (-amount)::text));

  -- A repeat of a request already done skips the checks; the ledger returns the same transaction.
  if not exists (select 1 from public.ledger_transactions t where t.idempotency_key = key) then
    perform private.require_feature('casino_real');
    -- Serializes this person's transfers, so the limits below are counted once.
    perform 1 from public.ledger_accounts a where a.id = private.ledger_account('casino', me) for update;
    reason := private.casino_real_closed_reason(null);
    if reason is not null then
      raise exception 'The casino is closed' using errcode = 'PT409', hint = 'casino_closed', detail = reason;
    end if;
    blockers := array(select private.casino_real_blockers(me));
    if 'locked' = any (blockers) then
      raise exception 'The casino is locked for you' using errcode = 'PT409', hint = 'locked';
    end if;
    if pg_catalog.cardinality(blockers) > 0 then
      raise exception 'You cannot use the real-money casino yet' using errcode = 'PT409', hint = 'not_eligible',
        detail = pg_catalog.array_to_string(blockers, ', ');
    end if;
    foreach k in array array['day', 'week', 'month'] loop
      lim := (private.casino_money_limit(me, 'transfer_' || k)).amount;
      if lim is not null then
        since := private.casino_period_start(k);
        if private.casino_transferred_in(me, since) + amount > lim then
          raise exception 'This is above your % transfer limit', k using errcode = 'PT409', hint = 'transfer_limit',
            detail = k;
        end if;
      end if;
    end loop;
    select a.balance into have from public.ledger_accounts a where a.id = private.ledger_account('available', me);
    if amount > have then
      raise exception 'Not enough available balance' using errcode = 'invalid_parameter_value',
        hint = 'not_enough_available';
    end if;
  end if;

  posted := private.post_transaction('casino_transfer_in', key, entries, null, 'casino_transfer', p_request_id::text);
  return query
  select posted,
    (select a.balance from public.ledger_accounts a where a.id = private.ledger_account('casino', me))::text,
    (select a.balance from public.ledger_accounts a where a.id = private.ledger_account('available', me))::text;
end;
$$;

-- Moves money from the casino back to available. Always allowed: a lock, a pause or a switch
-- never keeps a person's money in the casino (rules §7.4, §9.2).
create function public.transfer_from_casino(p_amount text, p_request_id uuid)
returns table (transaction_id bigint, casino text, available text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  amount numeric(20, 6);
  key text;
  have numeric;
  posted bigint;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  amount := private.parse_positive(p_amount, 'The amount', 6);
  key := 'casino-out:' || me::text || ':' || p_request_id::text;
  if not exists (select 1 from public.ledger_transactions t where t.idempotency_key = key) then
    select a.balance into have from public.ledger_accounts a
    where a.id = private.ledger_account('casino', me) for update;
    if amount > have then
      raise exception 'Not enough in the casino' using errcode = 'invalid_parameter_value', hint = 'not_enough_casino';
    end if;
  end if;
  posted := private.post_transaction('casino_transfer_out', key,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('casino', me), 'amount', amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', me), 'amount', (-amount)::text)),
    null, 'casino_transfer', p_request_id::text);
  return query
  select posted,
    (select a.balance from public.ledger_accounts a where a.id = private.ledger_account('casino', me))::text,
    (select a.balance from public.ledger_accounts a where a.id = private.ledger_account('available', me))::text;
end;
$$;

-- 8. Real rounds -----------------------------------------------------------------------------

-- The same shape as the demo rounds, plus the ledger transaction that settled the round. None
-- only when the round pays back exactly the bet (a 1x Wheel segment).
create table public.casino_rounds (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  game text not null check (game in ('roll', 'rise', 'wheel')),
  seed_id bigint not null references private.casino_seeds (id),
  nonce bigint not null check (nonce >= 0),
  bet numeric(20, 6) not null check (bet > 0),
  threshold integer check (threshold between 1 and 9998),
  roll_over boolean,
  win_chance numeric(20, 6) not null check (win_chance > 0 and win_chance < 100),
  multiplier numeric(20, 6) not null check (multiplier >= 0 and (game = 'wheel' or multiplier > 1)),
  result integer check (result between 0 and 9999),
  won boolean not null,
  payout numeric(20, 6) not null check (payout >= 0),
  rise_target numeric(20, 6) check (rise_target > 1),
  rise_stop numeric(20, 2) check (rise_stop >= 0),
  rise_edge numeric(20, 6) check (rise_edge >= 0 and rise_edge < 100),
  wheel_table_id bigint references public.casino_wheel_tables (id),
  wheel_segment integer check (wheel_segment >= 0),
  ledger_transaction_id bigint unique references public.ledger_transactions (id),
  request_id uuid not null,
  created_at timestamptz not null default pg_catalog.now(),
  unique (user_id, request_id),
  unique (seed_id, nonce),
  check ((ledger_transaction_id is null) = (payout = bet)),
  check (
    case game
      when 'roll' then
        threshold is not null and roll_over is not null and result is not null
        and rise_target is null and rise_stop is null and rise_edge is null
        and wheel_table_id is null and wheel_segment is null
        and won = (case when roll_over then result > threshold else result < threshold end)
        and won = (payout > 0)
      when 'rise' then
        rise_target is not null and rise_stop is not null and rise_edge is not null and multiplier = rise_target
        and threshold is null and roll_over is null and result is null
        and wheel_table_id is null and wheel_segment is null
        and (rise_stop >= rise_target) <= won
        and won <= (rise_stop + 0.01 > rise_target)
        and payout = case when won then pg_catalog.round(bet * multiplier, 6) else 0 end
      when 'wheel' then
        wheel_table_id is not null and wheel_segment is not null
        and threshold is null and roll_over is null and result is null
        and rise_target is null and rise_stop is null and rise_edge is null
        and won = (multiplier > 1)
        and payout = pg_catalog.round(bet * multiplier, 6)
      else false
    end
  )
);
alter table public.casino_rounds enable row level security;
create index casino_rounds_user on public.casino_rounds (user_id, created_at desc);

create trigger append_only before update or delete on public.casino_rounds
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_rounds
  for each statement execute function private.casino_demo_append_only();

-- The checks every real bet passes before its game's own (§5.4, §5.5, §6, §7). Locks the reserve
-- first and then the person's casino balance, so concurrent bets are settled one after another.
-- Returns the bet.
create function private.casino_real_bet(p_user uuid, p_game text, p_bet text)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  bet numeric;
  balance numeric;
  reason text;
  blockers text[];
  min_bet numeric := private.setting_numeric('casino.min_bet');
  per_second numeric := private.setting_numeric('casino.max_bets_per_second');
  day_start timestamptz := private.casino_period_start('day');
  used numeric;
  lim numeric;
  k text;
begin
  perform private.require_feature('casino_real');
  perform 1 from public.ledger_accounts a where a.id = private.ledger_account('casino_reserve') for update;
  select a.balance into balance from public.ledger_accounts a
  where a.id = private.ledger_account('casino', p_user) for update;

  reason := private.casino_real_closed_reason(p_game);
  if reason is not null then
    raise exception 'Real bets are closed' using errcode = 'PT409', hint = 'casino_closed', detail = reason;
  end if;
  blockers := array(select private.casino_real_blockers(p_user));
  if 'locked' = any (blockers) then
    raise exception 'The casino is locked for you' using errcode = 'PT409', hint = 'locked';
  end if;
  if pg_catalog.cardinality(blockers) > 0 then
    raise exception 'You cannot use the real-money casino yet' using errcode = 'PT409', hint = 'not_eligible',
      detail = pg_catalog.array_to_string(blockers, ', ');
  end if;
  perform private.casino_session_step(p_user);

  if (select pg_catalog.count(*) from public.casino_rounds r
      where r.user_id = p_user and r.created_at > pg_catalog.now() - interval '1 second') >= per_second
  then
    raise exception 'Too many bets in one second' using errcode = 'PT429', hint = 'too_fast';
  end if;
  begin
    bet := p_bet::numeric;
  exception when others then
    raise exception 'The bet is a number' using errcode = 'invalid_parameter_value';
  end;
  if bet is null or bet <> pg_catalog.round(bet, 6) or bet < min_bet then
    raise exception 'The bet is at least % with up to 6 decimals', min_bet
      using errcode = 'invalid_parameter_value', hint = 'bet_too_small';
  end if;
  if bet > balance then
    raise exception 'Not enough in the casino' using errcode = 'invalid_parameter_value', hint = 'not_enough_casino';
  end if;

  -- The platform's daily caps (V2, V3). A bet can lose at most itself.
  if not private.setting_is_unlimited('casino.user_daily_bet_limit') then
    lim := private.setting_numeric('casino.user_daily_bet_limit');
    select coalesce(pg_catalog.sum(r.bet), 0) into used from public.casino_rounds r
    where r.user_id = p_user and r.created_at >= day_start;
    if used + bet > lim then
      raise exception 'This is above the daily bet limit' using errcode = 'PT409', hint = 'daily_bet_limit';
    end if;
  end if;
  if not private.setting_is_unlimited('casino.user_daily_loss_limit') then
    lim := private.setting_numeric('casino.user_daily_loss_limit');
    select coalesce(pg_catalog.sum(r.bet - r.payout), 0) into used from public.casino_rounds r
    where r.user_id = p_user and r.created_at >= day_start;
    if used + bet > lim then
      raise exception 'This is above the daily loss limit' using errcode = 'PT409', hint = 'daily_loss_limit';
    end if;
  end if;
  -- The person's own loss limits (§7.1).
  foreach k in array array['day', 'week', 'month'] loop
    lim := (private.casino_money_limit(p_user, 'loss_' || k)).amount;
    if lim is not null then
      day_start := private.casino_period_start(k);
      select coalesce(pg_catalog.sum(r.bet - r.payout), 0) into used from public.casino_rounds r
      where r.user_id = p_user and r.created_at >= day_start;
      if used + bet > lim then
        raise exception 'This is above your % loss limit', k using errcode = 'PT409', hint = 'loss_limit', detail = k;
      end if;
    end if;
  end loop;
  return bet;
end;
$$;

-- Refuses a bet whose largest possible payout the reserve cannot carry (C4, C6). The reserve is
-- already locked by casino_real_bet.
create function private.casino_real_solvent(p_max_pay numeric)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  reserve numeric;
  cap numeric;
begin
  select a.balance into reserve from public.ledger_accounts a where a.id = private.ledger_account('casino_reserve');
  cap := least(reserve, reserve * private.setting_numeric('casino.max_payout_reserve_percent') / 100);
  if p_max_pay > cap then
    raise exception 'This bet could pay more than the casino can pay now' using errcode = 'PT409',
      hint = 'above_max_payout', detail = pg_catalog.trunc(cap, 6)::text;
  end if;
end;
$$;

-- The next round of the person's real pair, starting a first pair when they have none.
create function private.casino_real_draw(p_user uuid, out seed_id bigint, out nonce bigint, out draw bigint)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from private.casino_seeds s
                 where s.user_id = p_user and s.space = 'real' and s.revealed_at is null) then
    perform public.rotate_my_casino_seed('real', pg_catalog.left(private.casino_random_hex(), 16));
  end if;
  select d.seed_id, d.nonce, d.draw into seed_id, nonce, draw from private.casino_take_draw(p_user, 'real') d;
end;
$$;

-- Watches the reserve after a round (C7, C8): the house's loss on rounds since the start of the
-- UTC day, or since the owner last resumed, over the reserve before those rounds.
create function private.casino_reserve_watch()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  state public.casino_state;
  since timestamptz;
  reserve numeric;
  loss numeric;
  base numeric;
  drop_percent numeric;
  alert_at numeric := private.setting_numeric('casino.reserve_alert_drop_percent');
  pause_at numeric := private.setting_numeric('casino.reserve_pause_drop_percent');
  reserve_id bigint := private.ledger_account('casino_reserve');
begin
  select * into state from public.casino_state s where s.id for update;
  since := greatest(private.casino_period_start('day'), coalesce(state.real_resumed_at, '-infinity'::timestamptz));
  select a.balance into reserve from public.ledger_accounts a where a.id = reserve_id;
  -- The reserve is equity: a positive entry lowers it.
  select coalesce(pg_catalog.sum(e.amount), 0) into loss
  from public.ledger_transactions t
  join public.ledger_entries e on e.transaction_id = t.id and e.account_id = reserve_id
  where t.type = 'casino_round' and t.created_at >= since;
  base := reserve + loss;
  if loss <= 0 or base <= 0 then
    return;
  end if;
  drop_percent := loss / base * 100;

  if drop_percent >= alert_at then
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    select a, 'admin.casino_reserve',
      pg_catalog.jsonb_build_object('drop_percent', pg_catalog.round(drop_percent, 2)::text, 'since', since,
        'paused', drop_percent >= pause_at),
      'admin.casino_reserve:' || extract(epoch from since)::text || ':'
        || case when drop_percent >= pause_at then 'pause' else 'alert' end || ':' || a
    from private.casino_admins() a
    on conflict (dedupe_key) do nothing;
  end if;

  if drop_percent >= pause_at and state.real_paused_at is null then
    update public.casino_state s set real_paused_at = pg_catalog.now(), updated_at = pg_catalog.now() where s.id;
    insert into public.casino_actions (action, detail, reason, actor)
    values ('real_paused', pg_catalog.jsonb_build_object('drop_percent', pg_catalog.round(drop_percent, 2)::text),
      'Automatic pause: the casino reserve dropped ' || pg_catalog.round(drop_percent, 2)::text
        || '% from rounds since ' || since::text || ' (C8)', null);
  end if;
end;
$$;

-- Settles a round: one ledger transaction with the net result (none when it pays back exactly
-- the bet), then the reserve watch. Returns the transaction.
create function private.casino_real_settle(p_user uuid, p_request_id uuid, p_bet numeric, p_pay numeric)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  posted bigint;
begin
  if p_pay = p_bet then
    return null;
  end if;
  posted := private.post_transaction('casino_round', 'casino-round:' || p_user::text || ':' || p_request_id::text,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('casino', p_user), 'amount', (p_bet - p_pay)::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('casino_reserve'), 'amount', (p_pay - p_bet)::text)),
    null, 'casino_round', p_request_id::text);
  perform private.casino_reserve_watch();
  return posted;
end;
$$;

-- The person's casino balance, for the answers below.
create function private.casino_balance(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select a.balance::text from public.ledger_accounts a where a.id = private.ledger_account('casino', p_user)
$$;

-- One real Crown Roll bet. The same request id returns the same round.
create function public.play_casino_real_roll(p_bet text, p_threshold integer, p_over boolean, p_request_id uuid)
returns table (round_id bigint, result integer, won boolean, payout text, balance text, win_chance text,
               multiplier text, seed_id bigint, nonce bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  bet numeric;
  terms record;
  draw record;
  outcome integer;
  is_win boolean;
  pay numeric;
  posted bigint;
  new_round bigint;
  done public.casino_rounds;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into done from public.casino_rounds r where r.user_id = me and r.request_id = p_request_id;
  if found then
    if done.game <> 'roll' then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return query select done.id, done.result, done.won, done.payout::text, private.casino_balance(me),
      done.win_chance::text, done.multiplier::text, done.seed_id, done.nonce;
    return;
  end if;

  bet := private.casino_real_bet(me, 'roll', p_bet);
  select * into terms from private.casino_roll_terms(p_threshold, p_over);
  perform private.casino_real_solvent(pg_catalog.round(bet * terms.multiplier, 6));
  select * into draw from private.casino_real_draw(me);
  outcome := private.casino_roll_result(draw.draw);
  is_win := case when p_over then outcome > p_threshold else outcome < p_threshold end;
  pay := case when is_win then pg_catalog.round(bet * terms.multiplier, 6) else 0 end;

  posted := private.casino_real_settle(me, p_request_id, bet, pay);
  insert into public.casino_rounds (user_id, game, seed_id, nonce, bet, threshold, roll_over, win_chance,
    multiplier, result, won, payout, ledger_transaction_id, request_id)
  values (me, 'roll', draw.seed_id, draw.nonce, bet, p_threshold, p_over, terms.win_chance,
    pg_catalog.round(terms.multiplier, 6), outcome, is_win, pay, posted, p_request_id)
  returning id into new_round;

  return query select new_round, outcome, is_win, pay::numeric(20, 6)::text, private.casino_balance(me),
    terms.win_chance::numeric(20, 6)::text, pg_catalog.round(terms.multiplier, 6)::text, draw.seed_id, draw.nonce;
end;
$$;

-- One real Crown Rise bet. The same request id returns the same round.
create function public.play_casino_real_rise(p_bet text, p_target text, p_request_id uuid)
returns table (round_id bigint, stop text, target text, won boolean, payout text, balance text, win_chance text,
               seed_id bigint, nonce bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  bet numeric;
  aim numeric;
  edge numeric;
  draw record;
  stop_at numeric;
  is_win boolean;
  pay numeric;
  chance numeric;
  posted bigint;
  new_round bigint;
  done public.casino_rounds;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into done from public.casino_rounds r where r.user_id = me and r.request_id = p_request_id;
  if found then
    if done.game <> 'rise' then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return query select done.id, done.rise_stop::text, done.rise_target::text, done.won, done.payout::text,
      private.casino_balance(me), done.win_chance::text, done.seed_id, done.nonce;
    return;
  end if;

  bet := private.casino_real_bet(me, 'rise', p_bet);
  aim := private.casino_rise_target(p_target);
  perform private.casino_real_solvent(pg_catalog.round(bet * aim, 6));
  edge := private.setting_numeric('casino.house_edge_percent');

  select * into draw from private.casino_real_draw(me);
  stop_at := private.casino_rise_stop(draw.draw, edge);
  is_win := private.casino_rise_wins(draw.draw, edge, aim);
  pay := case when is_win then pg_catalog.round(bet * aim, 6) else 0 end;
  chance := pg_catalog.round((100 - edge) / aim, 6);

  posted := private.casino_real_settle(me, p_request_id, bet, pay);
  insert into public.casino_rounds (user_id, game, seed_id, nonce, bet, win_chance, multiplier, won, payout,
    ledger_transaction_id, request_id, rise_target, rise_stop, rise_edge)
  values (me, 'rise', draw.seed_id, draw.nonce, bet, chance, aim, is_win, pay, posted, p_request_id, aim, stop_at, edge)
  returning id into new_round;

  return query select new_round, stop_at::numeric(20, 2)::text, aim::numeric(20, 6)::text, is_win,
    pay::numeric(20, 6)::text, private.casino_balance(me), chance::numeric(20, 6)::text, draw.seed_id, draw.nonce;
end;
$$;

-- One real Royal Wheel bet on a table. The same request id returns the same round.
create function public.play_casino_real_wheel(p_bet text, p_table bigint, p_request_id uuid)
returns table (round_id bigint, segment integer, multiplier text, won boolean, payout text, balance text,
               seed_id bigint, nonce bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  bet numeric;
  wheel public.casino_wheel_tables;
  draw record;
  landed integer;
  times numeric;
  pay numeric;
  posted bigint;
  new_round bigint;
  done public.casino_rounds;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into done from public.casino_rounds r where r.user_id = me and r.request_id = p_request_id;
  if found then
    if done.game <> 'wheel' then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return query select done.id, done.wheel_segment, done.multiplier::text, done.won, done.payout::text,
      private.casino_balance(me), done.seed_id, done.nonce;
    return;
  end if;

  bet := private.casino_real_bet(me, 'wheel', p_bet);
  select * into wheel from public.casino_wheel_tables w where w.id = p_table and w.active;
  if not found or not private.casino_wheel_table_ok(wheel.segments) then
    raise exception 'This wheel is not available' using errcode = 'invalid_parameter_value',
      hint = 'table_unavailable';
  end if;
  perform private.casino_real_solvent(pg_catalog.round(bet * (select pg_catalog.max(m) from pg_catalog.unnest(wheel.segments) m), 6));

  select * into draw from private.casino_real_draw(me);
  landed := private.casino_wheel_segment(draw.draw, pg_catalog.cardinality(wheel.segments));
  times := wheel.segments[landed + 1];
  pay := pg_catalog.round(bet * times, 6);

  posted := private.casino_real_settle(me, p_request_id, bet, pay);
  insert into public.casino_rounds (user_id, game, seed_id, nonce, bet, win_chance, multiplier, won, payout,
    ledger_transaction_id, request_id, wheel_table_id, wheel_segment)
  values (me, 'wheel', draw.seed_id, draw.nonce, bet, pg_catalog.round(private.casino_wheel_win_chance(wheel.segments), 6),
    times, times > 1, pay, posted, p_request_id, wheel.id, landed)
  returning id into new_round;

  return query select new_round, landed, times::numeric(20, 6)::text, times > 1, pay::numeric(20, 6)::text,
    private.casino_balance(me), draw.seed_id, draw.nonce;
end;
$$;

-- 9. What a person reads ---------------------------------------------------------------------

-- Whether real bets are taken now, which games are open, what still keeps the caller out, their
-- balances, and the largest payout one bet may have now (C4; the largest bet is this divided by
-- the bet's multiplier, C6).
create function public.get_my_casino_real_status()
returns table (open boolean, closed_reason text, open_games text[], blockers text[], casino text, available text,
               max_payout text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  reason text := private.casino_real_closed_reason(null);
  reserve numeric;
begin
  select a.balance into reserve from public.ledger_accounts a where a.id = private.ledger_account('casino_reserve');
  return query select
    reason is null,
    reason,
    case when reason is null then array(select g.key from public.casino_games g
                                        where private.casino_game_open(g.key) order by g.key)
         else '{}'::text[] end,
    array(select private.casino_real_blockers(me)),
    private.casino_balance(me),
    (select a.balance from public.ledger_accounts a where a.id = private.ledger_account('available', me))::text,
    pg_catalog.trunc(least(reserve, reserve * private.setting_numeric('casino.max_payout_reserve_percent') / 100), 6)::text;
end;
$$;

-- The caller's real rounds, newest first, a page at a time, with what a player needs to check each.
create function public.get_my_casino_real_rounds(p_limit integer, p_before bigint default null)
returns table (id bigint, game text, bet text, threshold integer, roll_over boolean, win_chance text,
               multiplier text, result integer, won boolean, payout text, created_at timestamptz,
               seed_id bigint, nonce bigint, server_seed_hash text, client_seed text, server_seed text,
               rise_target text, rise_stop text, rise_edge text, wheel_table_id bigint, wheel_segment integer,
               wheel_segments text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_user();
  return query
    select r.id, r.game, r.bet::text, r.threshold, r.roll_over, r.win_chance::text, r.multiplier::text,
      r.result, r.won, r.payout::text, r.created_at, r.seed_id, r.nonce, s.server_seed_hash, s.client_seed,
      s.revealed_server_seed, r.rise_target::text, r.rise_stop::text,
      pg_catalog.trim_scale(r.rise_edge)::text, r.wheel_table_id, r.wheel_segment,
      (select pg_catalog.array_agg(pg_catalog.trim_scale(u.m)::text order by u.i)
       from public.casino_wheel_tables w, pg_catalog.unnest(w.segments) with ordinality u(m, i)
       where w.id = r.wheel_table_id)
    from public.casino_rounds r
    join private.casino_seeds s on s.id = r.seed_id
    where r.user_id = auth.uid() and (p_before is null or r.id < p_before)
    order by r.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 100);
end;
$$;

-- 10. What must always be true (§5.6) --------------------------------------------------------

-- Empty when every real round agrees with the ledger: each round's transaction moves exactly
-- bet - payout from the person's casino balance to the reserve, and every round transaction has
-- its round.
create function private.casino_real_problems()
returns table (problem text)
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.format('round %s does not match its ledger transaction', r.id)
  from public.casino_rounds r
  where r.ledger_transaction_id is not null and (
    coalesce((select e.amount from public.ledger_entries e
              where e.transaction_id = r.ledger_transaction_id
                and e.account_id = private.ledger_account('casino', r.user_id)), 0) <> r.bet - r.payout
    or coalesce((select e.amount from public.ledger_entries e
                 where e.transaction_id = r.ledger_transaction_id
                   and e.account_id = private.ledger_account('casino_reserve')), 0) <> r.payout - r.bet
    or (select pg_catalog.count(*) from public.ledger_entries e where e.transaction_id = r.ledger_transaction_id) <> 2
    or (select t.type from public.ledger_transactions t where t.id = r.ledger_transaction_id) <> 'casino_round')
  union all
  select pg_catalog.format('round transaction %s has no round', t.id)
  from public.ledger_transactions t
  where t.type = 'casino_round'
    and not exists (select 1 from public.casino_rounds r where r.ledger_transaction_id = t.id)
$$;

-- 11. Notices --------------------------------------------------------------------------------

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('admin.casino_reserve', 'admin', true, true);
alter table public.notification_events enable trigger guard;

-- Grants --------------------------------------------------------------------------------------

revoke all on table public.casino_disclosures, public.casino_acknowledgements, public.casino_rounds
  from public, anon, authenticated, service_role;

revoke all on function private.casino_admins() from public, anon, authenticated, service_role;
revoke all on function private.casino_owner_check() from public, anon, authenticated, service_role;
revoke all on function private.casino_real_missing() from public, anon, authenticated, service_role;
revoke all on function private.casino_real_closed_reason(text) from public, anon, authenticated, service_role;
revoke all on function private.casino_real_blockers(uuid) from public, anon, authenticated, service_role;
revoke all on function private.casino_session_step(uuid) from public, anon, authenticated, service_role;
revoke all on function private.casino_period_start(text) from public, anon, authenticated, service_role;
revoke all on function private.casino_money_limit(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.casino_transferred_in(uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.casino_real_bet(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function private.casino_real_solvent(numeric) from public, anon, authenticated, service_role;
revoke all on function private.casino_real_draw(uuid) from public, anon, authenticated, service_role;
revoke all on function private.casino_reserve_watch() from public, anon, authenticated, service_role;
revoke all on function private.casino_real_settle(uuid, uuid, numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function private.casino_balance(uuid) from public, anon, authenticated, service_role;
revoke all on function private.casino_real_problems() from public, anon, authenticated, service_role;

revoke all on function public.get_my_balances() from public, anon, authenticated, service_role;
revoke all on function public.admin_set_casino_real(boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_resume_casino_real(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_fund_casino_reserve(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_withdraw_casino_reserve(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_publish_casino_disclosure(text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_casino_disclosure() from public, anon, authenticated, service_role;
revoke all on function public.accept_casino_disclosure(integer) from public, anon, authenticated, service_role;
revoke all on function public.set_my_casino_money_limit(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_casino_money_limits() from public, anon, authenticated, service_role;
revoke all on function public.transfer_to_casino(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.transfer_from_casino(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.play_casino_real_roll(text, integer, boolean, uuid) from public, anon, authenticated, service_role;
revoke all on function public.play_casino_real_rise(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.play_casino_real_wheel(text, bigint, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_casino_real_status() from public, anon, authenticated, service_role;
revoke all on function public.get_my_casino_real_rounds(integer, bigint) from public, anon, authenticated, service_role;

grant execute on function public.get_my_balances() to authenticated;
grant execute on function public.admin_set_casino_real(boolean, text, uuid) to authenticated;
grant execute on function public.admin_resume_casino_real(text, uuid) to authenticated;
grant execute on function public.admin_fund_casino_reserve(text, text, uuid) to authenticated;
grant execute on function public.admin_withdraw_casino_reserve(text, text, uuid) to authenticated;
grant execute on function public.admin_publish_casino_disclosure(text, text, text, uuid) to authenticated;
grant execute on function public.get_casino_disclosure() to authenticated;
grant execute on function public.accept_casino_disclosure(integer) to authenticated;
grant execute on function public.set_my_casino_money_limit(text, text, uuid) to authenticated;
grant execute on function public.get_my_casino_money_limits() to authenticated;
grant execute on function public.transfer_to_casino(text, uuid) to authenticated;
grant execute on function public.transfer_from_casino(text, uuid) to authenticated;
grant execute on function public.play_casino_real_roll(text, integer, boolean, uuid) to authenticated;
grant execute on function public.play_casino_real_rise(text, text, uuid) to authenticated;
grant execute on function public.play_casino_real_wheel(text, bigint, uuid) to authenticated;
grant execute on function public.get_my_casino_real_status() to authenticated;
grant execute on function public.get_my_casino_real_rounds(integer, bigint) to authenticated;
