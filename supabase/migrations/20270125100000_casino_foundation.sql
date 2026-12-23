-- The casino, part 5c-1: settings, permission and switches, the seeds, and the outcome
-- formulas (docs/rules/casino.md, approved by the owner on 2026-12-22).
--
-- No money moves here and there are no bets yet: Crown Roll in demo is part 5c-2, and the
-- real path (its ledger accounts and master switch) is part 5c-5, which is not built before
-- the lawyer's answer or a licence (decision D1).
--
-- 1. Settings. C1–C8 hold the owner's approved values. The V values start empty, so nothing
--    that needs them can open (feature_requirements "casino_demo" and "casino_real").
-- 2. Switches. A kill switch and one switch per game, by an admin with casino.manage and a
--    fresh two-factor code; every change is in casino_actions and audit_log. The global
--    risk.kill_switch also stops the casino.
-- 3. Seeds (rules §3). One active pair per person and space (demo, real). The server seed is
--    32 random bytes in Vault (decision D10); only its SHA-256 hash is ever shown until the
--    person rotates the pair, which reveals it. The table sits in the private schema: no API
--    role can read it, and no function returns an active seed.
-- 4. Outcomes. HMAC-SHA256(server seed, "client seed:nonce"); the draw is its first 52 bits.
--    Everything after the HMAC is exact integer arithmetic, the same as src/lib/casino/fair.ts,
--    so a player's browser gets the same result to the last digit.

-- 1. Settings --------------------------------------------------------------------------------

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited, increase_needs_notice, description
) values
  ('casino.house_edge_percent', 'casino', 'decimal', 'percent', 0.01, 99.99, false, false,
    '[C1] The house edge of every game: the return to player is 100 minus this.'),
  ('casino.default_win_chance_percent', 'casino', 'decimal', 'percent', 0.01, 99.99, false, false,
    '[C2] The win chance a game starts with; its multiplier is (100 - edge) / this.'),
  ('casino.max_multiplier', 'casino', 'decimal', 'count', 1.01, 1000000, false, false,
    '[C3] The largest multiplier any bet may have, in every game.'),
  ('casino.max_payout_reserve_percent', 'casino', 'decimal', 'percent', 0.000001, 100, false, false,
    '[C4] The most one real bet may pay, as a percent of the casino reserve at the time of the bet.'),
  ('casino.min_bet', 'casino', 'decimal', 'usdt', 0.000001, null, false, false,
    '[C5] The smallest bet.'),
  ('casino.reserve_alert_drop_percent', 'casino', 'decimal', 'percent', 0.01, 100, false, false,
    '[C7] The owner is alerted when the casino reserve drops this percent within one UTC day.'),
  ('casino.reserve_pause_drop_percent', 'casino', 'decimal', 'percent', 0.01, 100, false, false,
    '[C8] New bets pause when the casino reserve drops this percent within one UTC day.'),
  ('casino.roll_max_win_chance_percent', 'casino', 'decimal', 'percent', 0.01, 99.99, false, false,
    '[V1] The largest win chance a Crown Roll bet may pick.'),
  ('casino.user_daily_bet_limit', 'casino', 'decimal', 'usdt', 0.000001, null, true, false,
    '[V2] The most one person may bet in one UTC day, with real money.'),
  ('casino.user_daily_loss_limit', 'casino', 'decimal', 'usdt', 0.000001, null, true, false,
    '[V3] The most net loss one person may take in one UTC day, with real money.'),
  ('casino.max_bets_per_second', 'casino', 'integer', 'count', 1, 1000, false, false,
    '[V4] The most bets one person may place in one second.'),
  ('casino.rtp_alert_drift_percent', 'casino', 'decimal', 'percent', 0.000001, 100, false, false,
    '[V6] The owner is alerted when a game''s actual return drifts this far from its expected return.'),
  ('casino.limit_raise_wait', 'casino', 'duration', null, null, null, false, false,
    '[V7] How long a person waits before a raised limit or a reopening takes effect.'),
  ('casino.reality_check_interval', 'casino', 'duration', null, null, null, false, false,
    '[V8] How often a playing person is shown their time and net result, by default.'),
  ('casino.correction_window', 'casino', 'duration', null, null, null, false, false,
    '[V11] How long after a round a proven system error may still be corrected.'),
  ('casino.demo_chips', 'casino', 'decimal', 'count', 0.000001, null, false, false,
    '[V12] The demo chips each person starts with and gets back at each reset.'),
  ('casino.demo_reset_period', 'casino', 'duration', null, null, null, false, false,
    '[V12] How often demo chips go back to the starting amount.');

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('casino.house_edge_percent', '"5"', pg_catalog.now(),
    'Approved by the owner with the 5c-0 casino rules (2026-12-22): C1', '3a0e5f0c-0000-4000-8000-0000000c0001'),
  ('casino.default_win_chance_percent', '"40"', pg_catalog.now(),
    'Approved by the owner with the 5c-0 casino rules (2026-12-22): C2', '3a0e5f0c-0000-4000-8000-0000000c0002'),
  ('casino.max_multiplier', '"50"', pg_catalog.now(),
    'Approved by the owner with the 5c-0 casino rules (2026-12-22): C3', '3a0e5f0c-0000-4000-8000-0000000c0003'),
  ('casino.max_payout_reserve_percent', '"1"', pg_catalog.now(),
    'Approved by the owner with the 5c-0 casino rules (2026-12-22): C4', '3a0e5f0c-0000-4000-8000-0000000c0004'),
  ('casino.min_bet', '"0.1"', pg_catalog.now(),
    'Approved by the owner with the 5c-0 casino rules (2026-12-22): C5', '3a0e5f0c-0000-4000-8000-0000000c0005'),
  ('casino.reserve_alert_drop_percent', '"10"', pg_catalog.now(),
    'Approved by the owner with the 5c-0 casino rules (2026-12-22): C7', '3a0e5f0c-0000-4000-8000-0000000c0007'),
  ('casino.reserve_pause_drop_percent', '"20"', pg_catalog.now(),
    'Approved by the owner with the 5c-0 casino rules (2026-12-22): C8', '3a0e5f0c-0000-4000-8000-0000000c0008');

-- Demo opens with the game values and the demo chips; real money needs every value.
insert into public.feature_requirements (feature, setting_key) values
  ('casino_demo', 'casino.house_edge_percent'),
  ('casino_demo', 'casino.default_win_chance_percent'),
  ('casino_demo', 'casino.max_multiplier'),
  ('casino_demo', 'casino.min_bet'),
  ('casino_demo', 'casino.roll_max_win_chance_percent'),
  ('casino_demo', 'casino.max_bets_per_second'),
  ('casino_demo', 'casino.demo_chips'),
  ('casino_demo', 'casino.demo_reset_period');

insert into public.feature_requirements (feature, setting_key)
select 'casino_real', s.key from public.settings s
where s.category = 'casino' and s.key not in ('casino.demo_chips', 'casino.demo_reset_period');

insert into public.permissions (key, description) values
  ('casino.manage', 'Manage the casino: its switches, games and values. Needs a fresh two-factor code.');

-- 2. Switches --------------------------------------------------------------------------------

create table public.casino_state (
  id boolean primary key default true check (id),
  kill_on boolean not null default false,
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.casino_state enable row level security;

insert into public.casino_state (id) values (true);

create trigger audit after insert or update or delete on public.casino_state
  for each row execute function private.audit_row_change('id');

-- The games. Each starts switched off.
create table public.casino_games (
  key text primary key check (key in ('roll', 'rise', 'wheel')),
  enabled boolean not null default false,
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.casino_games enable row level security;

insert into public.casino_games (key) values ('roll'), ('rise'), ('wheel');

create trigger audit after insert or update or delete on public.casino_games
  for each row execute function private.audit_row_change('key');

-- Every action on the casino, once per request (rules §9.5).
create table public.casino_actions (
  id bigint generated always as identity primary key,
  action text not null check (action in ('kill_on', 'kill_off', 'game_on', 'game_off')),
  game text references public.casino_games (key),
  detail jsonb not null default '{}',
  reason text not null check (pg_catalog.char_length(pg_catalog.btrim(reason)) between 3 and 500),
  actor uuid references auth.users (id),
  request_id uuid unique,
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.casino_actions enable row level security;
create index casino_actions_created on public.casino_actions (created_at desc);

create function private.casino_actions_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'casino_actions is append-only' using errcode = 'insufficient_privilege';
end;
$$;

create trigger append_only before update or delete on public.casino_actions
  for each row execute function private.casino_actions_append_only();
create trigger append_only_truncate before truncate on public.casino_actions
  for each statement execute function private.casino_actions_append_only();

-- Records an action once; false when this request id was already recorded for it.
create function private.casino_record(
  p_action text,
  p_game text,
  p_detail jsonb,
  p_reason text,
  p_request_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen public.casino_actions;
begin
  select * into seen from public.casino_actions a where a.request_id = p_request_id;
  if found then
    if seen.action <> p_action or seen.game is distinct from p_game then
      raise exception 'This request id was already used for something else' using errcode = 'PT409';
    end if;
    return false;
  end if;
  insert into public.casino_actions (action, game, detail, reason, actor, request_id)
  values (p_action, p_game, coalesce(p_detail, '{}'), p_reason, auth.uid(), p_request_id);
  return true;
end;
$$;

-- Raises unless the caller holds casino.manage with a fresh two-factor code, and checks the
-- reason and the request id.
create function private.casino_admin_check(p_reason text, p_request_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('casino.manage', true);
  perform private.require_reason(p_reason);
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- Stops or restarts every new bet. Nothing that leaves the casino ever depends on it.
create function public.admin_set_casino_kill(p_on boolean, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.casino_admin_check(p_reason, p_request_id);
  if p_on is null then
    raise exception 'On or off is required' using errcode = 'invalid_parameter_value';
  end if;

  perform 1 from public.casino_state s where s.id for update;
  if not private.casino_record(case when p_on then 'kill_on' else 'kill_off' end, null,
    '{}', p_reason, p_request_id)
  then
    return;
  end if;

  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  update public.casino_state s set kill_on = p_on, updated_at = pg_catalog.now() where s.id;
end;
$$;

-- Switches one game on or off. On needs every demo value (feature casino_demo).
create function public.admin_set_casino_game(p_game text, p_on boolean, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  missing text[];
begin
  perform private.casino_admin_check(p_reason, p_request_id);
  if p_on is null then
    raise exception 'On or off is required' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.casino_games g where g.key = p_game for update;
  if not found then
    raise exception 'Unknown game: %', p_game using errcode = 'invalid_parameter_value';
  end if;

  if not private.casino_record(case when p_on then 'game_on' else 'game_off' end, p_game,
    '{}', p_reason, p_request_id)
  then
    return;
  end if;

  if p_on then
    missing := array(select private.missing_settings('casino_demo'));
    if pg_catalog.cardinality(missing) > 0 then
      raise exception 'This game cannot be switched on yet'
        using errcode = 'PT503', hint = 'missing',
          detail = 'Missing settings: ' || pg_catalog.array_to_string(missing, ', ');
    end if;
  end if;

  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  update public.casino_games g set enabled = p_on, updated_at = pg_catalog.now() where g.key = p_game;
end;
$$;

-- Whether a game takes new bets now: switched on, and neither kill switch on.
create function private.casino_game_open(p_game text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select g.enabled from public.casino_games g where g.key = p_game), false)
    and not (select s.kill_on from public.casino_state s where s.id)
    and not coalesce((private.setting_value('risk.kill_switch') #>> '{}')::boolean, false);
$$;

-- 3. Seeds -----------------------------------------------------------------------------------

create table private.casino_seeds (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  space text not null check (space in ('demo', 'real')),
  -- The Vault secret holding the server seed while the pair is active; null once revealed.
  server_seed_secret uuid,
  server_seed_hash text not null check (server_seed_hash ~ '^[0-9a-f]{64}$'),
  client_seed text not null
    check (pg_catalog.char_length(client_seed) between 1 and 64 and client_seed !~ '[[:cntrl:]]'),
  next_nonce bigint not null default 0 check (next_nonce >= 0),
  created_at timestamptz not null default pg_catalog.now(),
  revealed_at timestamptz,
  revealed_server_seed text check (revealed_server_seed ~ '^[0-9a-f]{64}$'),
  check ((revealed_at is null) = (revealed_server_seed is null)),
  check ((revealed_at is null) = (server_seed_secret is not null)),
  check (revealed_server_seed is null
    or server_seed_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(revealed_server_seed, 'UTF8')), 'hex'))
);
alter table private.casino_seeds enable row level security;

-- One active pair per person and space.
create unique index casino_seeds_active on private.casino_seeds (user_id, space) where revealed_at is null;
create index casino_seeds_user on private.casino_seeds (user_id, space, id desc);

-- A pair only moves forward: the nonce goes up, and a revealed pair never changes again.
create function private.guard_casino_seeds()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- Only together with the account itself (on delete cascade).
    if exists (select 1 from auth.users u where u.id = old.user_id) then
      raise exception 'Seeds are never deleted' using errcode = 'restrict_violation';
    end if;
    return old;
  end if;
  if old.revealed_at is not null
    or (new.id, new.user_id, new.space, new.server_seed_hash, new.client_seed, new.created_at)
      is distinct from (old.id, old.user_id, old.space, old.server_seed_hash, old.client_seed, old.created_at)
    or new.next_nonce < old.next_nonce
  then
    raise exception 'A seed pair only moves forward' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on private.casino_seeds
  for each row execute function private.guard_casino_seeds();

-- 32 bytes from the strong generator behind gen_random_uuid, as 64 hex digits.
create function private.casino_random_hex()
returns text
language sql
volatile
set search_path = ''
as $$
  select pg_catalog.encode(pg_catalog.sha256(
    pg_catalog.uuid_send(pg_catalog.gen_random_uuid())
    || pg_catalog.uuid_send(pg_catalog.gen_random_uuid())
    || pg_catalog.uuid_send(pg_catalog.gen_random_uuid())
  ), 'hex');
$$;

create function private.casino_check_space(p_space text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_space is null or p_space not in ('demo', 'real') then
    raise exception 'The space is demo or real' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- The person's pairs in one space, newest first: the active one (its server seed hidden) and
-- the revealed ones, which a player checks rounds against.
create function public.get_my_casino_seeds(p_space text, p_limit integer default 20)
returns table (
  id bigint,
  server_seed_hash text,
  client_seed text,
  next_nonce bigint,
  created_at timestamptz,
  revealed_at timestamptz,
  server_seed text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = 'insufficient_privilege'; end if;
  perform private.casino_check_space(p_space);
  return query
    select s.id, s.server_seed_hash, s.client_seed, s.next_nonce, s.created_at, s.revealed_at,
      s.revealed_server_seed
    from private.casino_seeds s
    where s.user_id = auth.uid() and s.space = p_space
    order by s.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 100);
end;
$$;

-- Starts a new pair with the given client seed. An active pair is revealed first: its server
-- seed is returned and kept for checking, and its Vault secret is removed.
-- Returns the revealed pair's seed (null when there was none) and the new pair's hash.
create function public.rotate_my_casino_seed(p_space text, p_client_seed text)
returns table (revealed_id bigint, revealed_server_seed text, new_id bigint, new_server_seed_hash text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  old_pair private.casino_seeds;
  old_seed text;
  seed text := private.casino_random_hex();
  secret uuid;
begin
  if me is null then raise exception 'Sign in first' using errcode = 'insufficient_privilege'; end if;
  perform private.casino_check_space(p_space);
  if p_client_seed is null or pg_catalog.char_length(p_client_seed) not between 1 and 64
    or p_client_seed ~ '[[:cntrl:]]'
  then
    raise exception 'A client seed is 1 to 64 characters, with no control characters'
      using errcode = 'invalid_parameter_value';
  end if;

  select * into old_pair from private.casino_seeds s
  where s.user_id = me and s.space = p_space and s.revealed_at is null
  for update;
  if found then
    select d.decrypted_secret into old_seed from vault.decrypted_secrets d where d.id = old_pair.server_seed_secret;
    if old_seed is null then
      raise exception 'The active server seed is missing' using errcode = 'data_corrupted';
    end if;
    -- The revealed row no longer points at a secret; the trigger allows this one change.
    update private.casino_seeds s
    set revealed_at = pg_catalog.now(), revealed_server_seed = old_seed, server_seed_secret = null
    where s.id = old_pair.id and s.revealed_at is null;
    delete from vault.secrets v where v.id = old_pair.server_seed_secret;
  end if;

  secret := vault.create_secret(seed, null, 'casino server seed');
  insert into private.casino_seeds (user_id, space, server_seed_secret, server_seed_hash, client_seed)
  values (me, p_space, secret,
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(seed, 'UTF8')), 'hex'), p_client_seed)
  returning id into new_id;

  revealed_id := old_pair.id;
  revealed_server_seed := old_seed;
  new_server_seed_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(seed, 'UTF8')), 'hex');
  return next;
end;
$$;

-- 4. Outcomes --------------------------------------------------------------------------------

-- 2^52: every draw is below this.
create function private.casino_draw_range()
returns numeric
language sql
immutable
set search_path = ''
as $$ select 4503599627370496::numeric $$;

-- The draw of one round: the first 52 bits of HMAC-SHA256(server seed, "client seed:nonce").
create function private.casino_draw(p_server_seed text, p_client_seed text, p_nonce bigint)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select ('x' || '000' || pg_catalog.left(pg_catalog.encode(private.hmac_sha256(
    pg_catalog.convert_to(p_server_seed, 'UTF8'),
    pg_catalog.convert_to(p_client_seed || ':' || p_nonce::text, 'UTF8')
  ), 'hex'), 13))::bit(64)::bigint;
$$;

-- Crown Roll: the result in hundredths, 0 to 9999 (shown as 0.00 to 99.99).
create function private.casino_roll_result(p_draw bigint)
returns integer
language sql
immutable
set search_path = ''
as $$ select pg_catalog.div(p_draw::numeric * 10000, private.casino_draw_range())::integer $$;

-- Royal Wheel: the segment that comes up, 0 to segments - 1.
create function private.casino_wheel_segment(p_draw bigint, p_segments integer)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_segments is null or p_segments < 2 then
    raise exception 'A wheel needs at least two segments' using errcode = 'invalid_parameter_value';
  end if;
  return pg_catalog.div(p_draw::numeric * p_segments, private.casino_draw_range())::integer;
end;
$$;

-- Crown Rise: where the rise stops, (1 - E) / (1 - r), rounded down to hundredths.
create function private.casino_rise_stop(p_draw bigint, p_edge_percent numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.div((100 - p_edge_percent) * private.casino_draw_range(),
    private.casino_draw_range() - p_draw) / 100;
$$;

-- Crown Rise wins when the exact stop point, before any rounding, reaches the target.
create function private.casino_rise_wins(p_draw bigint, p_edge_percent numeric, p_target numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (100 - p_edge_percent) * private.casino_draw_range()
    >= p_target * 100 * (private.casino_draw_range() - p_draw);
$$;

-- Takes the next round of a person's active pair: its nonce goes up by one, and the round's
-- draw comes back. For the betting functions only (part 5c-2), inside their transaction.
create function private.casino_take_draw(p_user uuid, p_space text, out seed_id bigint, out nonce bigint, out draw bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  pair private.casino_seeds;
  seed text;
begin
  select * into pair from private.casino_seeds s
  where s.user_id = p_user and s.space = p_space and s.revealed_at is null
  for update;
  if not found then
    raise exception 'Start a seed pair first' using errcode = 'PT409', hint = 'no_seed';
  end if;
  select d.decrypted_secret into seed from vault.decrypted_secrets d where d.id = pair.server_seed_secret;
  if seed is null then
    raise exception 'The active server seed is missing' using errcode = 'data_corrupted';
  end if;
  update private.casino_seeds s set next_nonce = s.next_nonce + 1 where s.id = pair.id;
  seed_id := pair.id;
  nonce := pair.next_nonce;
  draw := private.casino_draw(seed, pair.client_seed, pair.next_nonce);
end;
$$;

-- Grants --------------------------------------------------------------------------------------

revoke all on table private.casino_seeds from public, anon, authenticated, service_role;

revoke all on function private.casino_actions_append_only() from public, anon, authenticated, service_role;
revoke all on function private.casino_record(text, text, jsonb, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.casino_admin_check(text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.casino_game_open(text) from public, anon, authenticated, service_role;
revoke all on function private.guard_casino_seeds() from public, anon, authenticated, service_role;
revoke all on function private.casino_random_hex() from public, anon, authenticated, service_role;
revoke all on function private.casino_check_space(text) from public, anon, authenticated, service_role;
revoke all on function private.casino_draw_range() from public, anon, authenticated, service_role;
revoke all on function private.casino_draw(text, text, bigint) from public, anon, authenticated, service_role;
revoke all on function private.casino_roll_result(bigint) from public, anon, authenticated, service_role;
revoke all on function private.casino_wheel_segment(bigint, integer) from public, anon, authenticated, service_role;
revoke all on function private.casino_rise_stop(bigint, numeric) from public, anon, authenticated, service_role;
revoke all on function private.casino_rise_wins(bigint, numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function private.casino_take_draw(uuid, text) from public, anon, authenticated, service_role;

revoke all on function public.admin_set_casino_kill(boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_casino_game(text, boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_casino_seeds(text, integer) from public, anon, authenticated, service_role;
revoke all on function public.rotate_my_casino_seed(text, text) from public, anon, authenticated, service_role;

grant execute on function public.admin_set_casino_kill(boolean, text, uuid) to authenticated;
grant execute on function public.admin_set_casino_game(text, boolean, text, uuid) to authenticated;
grant execute on function public.get_my_casino_seeds(text, integer) to authenticated;
grant execute on function public.rotate_my_casino_seed(text, text) to authenticated;
