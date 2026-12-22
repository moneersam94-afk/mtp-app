-- Step 5c-2: Crown Roll in the demo casino (docs/rules/casino.md §1.4, §2.1, §3, §5.6).
-- Virtual chips only: nothing here reads or writes a real ledger account, and no chip can
-- ever become real money (rules §1.4, decision D6: a balance apart from the trading demo).
--
-- 1. Every player gets casino.demo_chips the first time they open the demo casino. They may
--    reset the balance themselves, at most once per casino.demo_reset_period, as in the
--    trading demo. Every reset stays in the history.
-- 2. A bet takes the next round of the player's demo seed pair (5c-1). A first pair is
--    started on the first bet when the player has none. The result, the win and the payout
--    are settled in the same transaction as the chips: no round is ever open.
-- 3. Crown Roll: a result 0.00 to 99.99 (hundredths 0 to 9999). "Under T" wins when the
--    result is below T, a chance of T%. "Over T" wins when the result is above T, a chance of
--    (99.99 - T)%. Multiplier = (100 - edge) / chance, never above casino.max_multiplier.
--    The payout is bet x multiplier, rounded to 6 decimals to the nearest (decision D8).
-- 4. The demo has no reserve: a bet is limited by the player's chips, casino.min_bet and
--    casino.max_bets_per_second. Reserve limits and daily caps belong to real money (5c-5).
-- 5. Every bet carries a request id: the same request twice plays once.
--
-- The chips ledger is double-entry: each row moves the player's chips against a virtual
-- house, and the two always sum to zero.

-- 1. Chips -----------------------------------------------------------------------------------

create table public.casino_demo_accounts (
  user_id uuid primary key references public.profiles (id),
  chips numeric(20, 6) not null check (chips >= 0),
  -- The current period began at the first visit or at the last reset.
  period_started_at timestamptz not null,
  last_reset_at timestamptz,
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.casino_demo_accounts enable row level security;

create table public.casino_demo_rounds (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.casino_demo_accounts (user_id),
  game text not null check (game = 'roll'),
  seed_id bigint not null references private.casino_seeds (id),
  nonce bigint not null check (nonce >= 0),
  bet numeric(20, 6) not null check (bet > 0),
  -- Crown Roll: the threshold in hundredths and the side the player picked.
  threshold integer not null check (threshold between 1 and 9998),
  roll_over boolean not null,
  win_chance numeric(20, 6) not null check (win_chance > 0 and win_chance < 100),
  multiplier numeric(20, 6) not null check (multiplier > 1),
  result integer not null check (result between 0 and 9999),
  won boolean not null,
  payout numeric(20, 6) not null check (payout >= 0),
  request_id uuid not null,
  created_at timestamptz not null default pg_catalog.now(),
  unique (user_id, request_id),
  unique (seed_id, nonce),
  check (won = (case when roll_over then result > threshold else result < threshold end)),
  check (won = (payout > 0))
);
alter table public.casino_demo_rounds enable row level security;
create index casino_demo_rounds_user on public.casino_demo_rounds (user_id, id desc);

create table public.casino_demo_transactions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.casino_demo_accounts (user_id),
  kind text not null check (kind in ('start', 'reset', 'round')),
  chips_change numeric(20, 6) not null,
  -- The virtual house on the other side: what the demo creates or takes back.
  house_change numeric(20, 6) not null,
  round_id bigint unique references public.casino_demo_rounds (id),
  -- The same event twice is posted once.
  dedupe_key text not null unique,
  created_at timestamptz not null default pg_catalog.now(),
  check (chips_change + house_change = 0),
  check ((kind = 'round') = (round_id is not null))
);
alter table public.casino_demo_transactions enable row level security;
create index casino_demo_transactions_user on public.casino_demo_transactions (user_id, id desc);

create function private.casino_demo_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'insufficient_privilege';
end;
$$;

create trigger append_only before update or delete on public.casino_demo_rounds
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_demo_rounds
  for each statement execute function private.casino_demo_append_only();
create trigger append_only before update or delete on public.casino_demo_transactions
  for each row execute function private.casino_demo_append_only();
create trigger append_only_truncate before truncate on public.casino_demo_transactions
  for each statement execute function private.casino_demo_append_only();

create function private.casino_demo_post(p_user uuid, p_kind text, p_chips numeric, p_round bigint, p_dedupe text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  posted bigint;
begin
  insert into public.casino_demo_transactions (user_id, kind, chips_change, house_change, round_id, dedupe_key)
  values (p_user, p_kind, p_chips, -p_chips, p_round, p_dedupe)
  on conflict (dedupe_key) do nothing
  returning id into posted;
  if posted is not null then
    update public.casino_demo_accounts a set chips = a.chips + p_chips where a.user_id = p_user;
  end if;
  return posted;
end;
$$;

-- The player's chips account, locked, made with casino.demo_chips on the first visit.
create function private.casino_demo_account(p_user uuid)
returns public.casino_demo_accounts
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.casino_demo_accounts;
begin
  perform private.require_feature('casino_demo');
  select * into account from public.casino_demo_accounts a where a.user_id = p_user for update;
  if not found then
    insert into public.casino_demo_accounts (user_id, chips, period_started_at)
    values (p_user, 0, pg_catalog.now())
    on conflict (user_id) do nothing;
    perform private.casino_demo_post(p_user, 'start', private.setting_numeric('casino.demo_chips'), null,
      'casino-demo-start:' || p_user::text);
    select * into account from public.casino_demo_accounts a where a.user_id = p_user for update;
  end if;
  return account;
end;
$$;

-- What the chips owe to their history. Empty when everything agrees (rules §5.6).
create function private.casino_demo_problems()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.format('Casino demo chips of %s do not match their history', a.user_id)
  from public.casino_demo_accounts a
  where a.chips <> coalesce((select sum(x.chips_change) from public.casino_demo_transactions x
                             where x.user_id = a.user_id), 0)
  union all
  select pg_catalog.format('Casino demo round %s has no single matching movement', r.id)
  from public.casino_demo_rounds r
  where (select count(*) from public.casino_demo_transactions x
         where x.round_id = r.id and x.chips_change = r.payout - r.bet) <> 1;
$$;

create function private.casino_demo_next_reset(account public.casino_demo_accounts)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(account.last_reset_at, account.created_at) + private.setting_duration('casino.demo_reset_period');
$$;

-- The caller's chips. Opens the account on the first visit.
create function public.get_my_casino_demo_wallet()
returns table (chips text, starting_chips text, period_started_at timestamptz, period_result text,
               next_reset_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.casino_demo_accounts := private.casino_demo_account(private.require_user());
begin
  return query
    select account.chips::text,
      private.setting_numeric('casino.demo_chips')::numeric(20, 6)::text,
      account.period_started_at,
      coalesce((select sum(x.chips_change) from public.casino_demo_transactions x
                where x.user_id = account.user_id and x.kind = 'round'
                  and x.created_at >= account.period_started_at), 0)::numeric(20, 6)::text,
      private.casino_demo_next_reset(account);
end;
$$;

-- Puts the chips back to casino.demo_chips.
create function public.reset_my_casino_demo(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  account public.casino_demo_accounts;
  dedupe text := 'casino-demo-reset:' || p_request_id::text;
  owner_id uuid;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  account := private.casino_demo_account(me);
  select x.user_id into owner_id from public.casino_demo_transactions x where x.dedupe_key = dedupe;
  if found then
    if owner_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return;
  end if;
  if pg_catalog.now() < private.casino_demo_next_reset(account) then
    raise exception 'The demo chips can be reset from %', private.casino_demo_next_reset(account)
      using errcode = 'PT409', hint = 'reset_too_soon';
  end if;
  perform private.casino_demo_post(me, 'reset', private.setting_numeric('casino.demo_chips') - account.chips,
    null, dedupe);
  update public.casino_demo_accounts a
  set period_started_at = pg_catalog.now(), last_reset_at = pg_catalog.now()
  where a.user_id = me;
end;
$$;

-- 2. Crown Roll ------------------------------------------------------------------------------

-- What a Crown Roll pick pays, before any bet: the chance and the multiplier for a threshold
-- (hundredths) and a side. Raises when the pick is outside the allowed chances.
create function private.casino_roll_terms(p_threshold integer, p_over boolean,
  out win_chance numeric, out multiplier numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  edge numeric := private.setting_numeric('casino.house_edge_percent');
  max_multiplier numeric := private.setting_numeric('casino.max_multiplier');
  max_chance numeric := private.setting_numeric('casino.roll_max_win_chance_percent');
begin
  if p_threshold is null or p_over is null or p_threshold not between 1 and 9998 then
    raise exception 'The threshold is 0.01 to 99.98' using errcode = 'invalid_parameter_value';
  end if;
  win_chance := case when p_over then 9999 - p_threshold else p_threshold end / 100.0;
  -- The smallest chance is the one that pays the highest multiplier (rules §2.1, C3).
  -- A chance at or above 100 - edge would pay 1x or less: never a real win.
  if win_chance * max_multiplier < 100 - edge or win_chance > max_chance or win_chance >= 100 - edge then
    raise exception 'The chance must be % to %', pg_catalog.ceil((100 - edge) / max_multiplier * 100) / 100,
      max_chance using errcode = 'invalid_parameter_value', hint = 'chance_out_of_range';
  end if;
  multiplier := (100 - edge) / win_chance;
end;
$$;

-- What the Crown Roll screen shows before a bet (rules §2.1): the edge, the allowed chances,
-- the default pick, the smallest bet, and whether the game takes bets now. Amounts as text.
create function public.get_casino_demo_roll_terms()
returns table (open boolean, house_edge text, max_multiplier text, min_chance text, max_chance text,
               default_chance text, min_bet text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  edge numeric;
  top numeric;
begin
  perform private.require_user();
  perform private.require_feature('casino_demo');
  edge := private.setting_numeric('casino.house_edge_percent');
  top := private.setting_numeric('casino.max_multiplier');
  return query select private.casino_game_open('roll'), edge::text, top::text,
    pg_catalog.trim_scale(pg_catalog.ceil((100 - edge) / top * 100) / 100)::text,
    private.setting_numeric('casino.roll_max_win_chance_percent')::text,
    private.setting_numeric('casino.default_win_chance_percent')::text,
    private.setting_numeric('casino.min_bet')::text;
end;
$$;

-- One Crown Roll bet in the demo. p_bet is a decimal string in chips; p_threshold is in
-- hundredths. Returns the round; the same request id returns the same round.
create function public.play_casino_demo_roll(p_bet text, p_threshold integer, p_over boolean, p_request_id uuid)
returns table (round_id bigint, result integer, won boolean, payout text, chips text, win_chance text,
               multiplier text, seed_id bigint, nonce bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  account public.casino_demo_accounts;
  bet numeric;
  terms record;
  draw record;
  outcome integer;
  is_win boolean;
  pay numeric;
  new_round bigint;
  done public.casino_demo_rounds;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  account := private.casino_demo_account(me);

  -- The same request again: the round it already played.
  select * into done from public.casino_demo_rounds r where r.user_id = me and r.request_id = p_request_id;
  if found then
    return query select done.id, done.result, done.won, done.payout::text, account.chips::text,
      done.win_chance::text, done.multiplier::text, done.seed_id, done.nonce;
    return;
  end if;

  if not private.casino_game_open('roll') then
    raise exception 'Crown Roll is closed' using errcode = 'PT409', hint = 'game_closed';
  end if;
  if (select count(*) from public.casino_demo_rounds r
      where r.user_id = me and r.created_at > pg_catalog.now() - interval '1 second')
     >= private.setting_numeric('casino.max_bets_per_second')
  then
    raise exception 'Too many bets in one second' using errcode = 'PT429', hint = 'too_fast';
  end if;

  begin
    bet := p_bet::numeric;
  exception when others then
    raise exception 'The bet is a number' using errcode = 'invalid_parameter_value';
  end;
  if bet is null or bet <> pg_catalog.round(bet, 6) or bet < private.setting_numeric('casino.min_bet') then
    raise exception 'The bet is at least % with up to 6 decimals', private.setting_numeric('casino.min_bet')
      using errcode = 'invalid_parameter_value', hint = 'bet_too_small';
  end if;
  if bet > account.chips then
    raise exception 'Not enough chips' using errcode = 'invalid_parameter_value', hint = 'not_enough_chips';
  end if;

  select * into terms from private.casino_roll_terms(p_threshold, p_over);

  -- The first bet of a player with no seed pair starts one with a random client seed.
  if not exists (select 1 from private.casino_seeds s
                 where s.user_id = me and s.space = 'demo' and s.revealed_at is null) then
    perform public.rotate_my_casino_seed('demo', pg_catalog.left(private.casino_random_hex(), 16));
  end if;

  select * into draw from private.casino_take_draw(me, 'demo');
  outcome := private.casino_roll_result(draw.draw);
  is_win := case when p_over then outcome > p_threshold else outcome < p_threshold end;
  pay := case when is_win then pg_catalog.round(bet * terms.multiplier, 6) else 0 end;

  insert into public.casino_demo_rounds (user_id, game, seed_id, nonce, bet, threshold, roll_over, win_chance,
    multiplier, result, won, payout, request_id)
  values (me, 'roll', draw.seed_id, draw.nonce, bet, p_threshold, p_over, terms.win_chance,
    pg_catalog.round(terms.multiplier, 6), outcome, is_win, pay, p_request_id)
  returning id into new_round;
  perform private.casino_demo_post(me, 'round', pay - bet, new_round, 'casino-demo-round:' || new_round::text);

  return query select new_round, outcome, is_win, pay::numeric(20, 6)::text,
    (account.chips + pay - bet)::numeric(20, 6)::text, terms.win_chance::numeric(20, 6)::text,
    pg_catalog.round(terms.multiplier, 6)::text, draw.seed_id, draw.nonce;
end;
$$;

-- The caller's demo rounds, newest first, a page at a time, with what a player needs to check
-- each one: the pair's hash and client seed, the nonce, and the server seed once revealed.
create function public.get_my_casino_demo_rounds(p_limit integer, p_before bigint default null)
returns table (id bigint, game text, bet text, threshold integer, roll_over boolean, win_chance text,
               multiplier text, result integer, won boolean, payout text, created_at timestamptz,
               seed_id bigint, nonce bigint, server_seed_hash text, client_seed text, server_seed text)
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
      s.revealed_server_seed
    from public.casino_demo_rounds r
    join private.casino_seeds s on s.id = r.seed_id
    where r.user_id = auth.uid() and (p_before is null or r.id < p_before)
    order by r.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 100);
end;
$$;

-- Grants --------------------------------------------------------------------------------------

revoke all on table public.casino_demo_accounts, public.casino_demo_rounds, public.casino_demo_transactions
  from public, anon, authenticated, service_role;

revoke all on function private.casino_demo_append_only() from public, anon, authenticated, service_role;
revoke all on function private.casino_demo_post(uuid, text, numeric, bigint, text) from public, anon, authenticated, service_role;
revoke all on function private.casino_demo_account(uuid) from public, anon, authenticated, service_role;
revoke all on function private.casino_demo_problems() from public, anon, authenticated, service_role;
revoke all on function private.casino_demo_next_reset(public.casino_demo_accounts) from public, anon, authenticated, service_role;
revoke all on function private.casino_roll_terms(integer, boolean) from public, anon, authenticated, service_role;

revoke all on function public.get_my_casino_demo_wallet() from public, anon, authenticated, service_role;
revoke all on function public.get_casino_demo_roll_terms() from public, anon, authenticated, service_role;
revoke all on function public.reset_my_casino_demo(uuid) from public, anon, authenticated, service_role;
revoke all on function public.play_casino_demo_roll(text, integer, boolean, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_casino_demo_rounds(integer, bigint) from public, anon, authenticated, service_role;

grant execute on function public.get_my_casino_demo_wallet() to authenticated;
grant execute on function public.get_casino_demo_roll_terms() to authenticated;
grant execute on function public.reset_my_casino_demo(uuid) to authenticated;
grant execute on function public.play_casino_demo_roll(text, integer, boolean, uuid) to authenticated;
grant execute on function public.get_my_casino_demo_rounds(integer, bigint) to authenticated;
