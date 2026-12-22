-- Step 5c-3: Crown Rise and the Royal Wheel in the demo casino (docs/rules/casino.md §2.2, §2.3).
-- The same chips, seed pairs, request ids and limits as Crown Roll (5c-2). Virtual chips only:
-- nothing here reads or writes a real ledger account.
--
-- 1. Crown Rise: the player picks a target multiplier (up to 6 decimals). The stop point comes
--    from the seeds, (1 - E) / (1 - r), and is shown rounded down to 2 decimals. The bet wins
--    when the exact stop reaches the target and pays bet x target, rounded to 6 decimals
--    (decision D8). Chance = (100 - E) / target %. Targets go from the smallest that keeps the
--    chance within casino.roll_max_win_chance_percent (and never below 1.01) to
--    casino.max_multiplier. No cash-out during the rise (decision D12).
-- 2. Royal Wheel: equal segments, each with a multiplier, 0 allowed. A table never changes
--    once written; the owner adds new ones (5c-6). The default table is 5 segments, two of them
--    at 2.375x: a 40% chance and a 95% return (C2). A bet is refused on a table that does not
--    match the approved terms now: mean multiplier exactly (100 - E) / 100, no segment above
--    casino.max_multiplier, at least one segment above 1x. The bet always pays bet x segment;
--    it counts as a win when the segment is above 1x.
-- 3. One history for the three games: casino_demo_rounds gets the columns Rise and the Wheel
--    need, and a check per game that the stored result, win and payout agree.

-- 1. Wheel tables ----------------------------------------------------------------------------

create table public.casino_wheel_tables (
  id bigint generated always as identity primary key,
  segments numeric(20, 6)[] not null check (
    pg_catalog.array_ndims(segments) = 1
    and pg_catalog.cardinality(segments) between 2 and 100
    and pg_catalog.array_position(segments, null) is null
    and 0 <= all (segments)
  ),
  active boolean not null default true,
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.casino_wheel_tables enable row level security;

-- A table that rounds were played on never changes: only switching it on or off is allowed.
create function private.casino_wheel_table_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or new.id <> old.id or new.segments is distinct from old.segments
     or new.created_at <> old.created_at then
    raise exception 'A wheel table never changes; add a new one' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger guard before update or delete on public.casino_wheel_tables
  for each row execute function private.casino_wheel_table_guard();
create trigger append_only_truncate before truncate on public.casino_wheel_tables
  for each statement execute function private.casino_demo_append_only();

insert into public.casino_wheel_tables (segments) values ('{2.375, 0, 2.375, 0, 0}');

-- Whether a table matches the approved terms now (rules §2.3).
create function private.casino_wheel_table_ok(p_segments numeric[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select pg_catalog.sum(m) * 100 = (100 - private.setting_numeric('casino.house_edge_percent'))
                                       * pg_catalog.cardinality(p_segments)
        and pg_catalog.max(m) <= private.setting_numeric('casino.max_multiplier')
        and pg_catalog.max(m) > 1
     from pg_catalog.unnest(p_segments) m),
    false);
$$;

-- The share of segments above 1x, in percent.
create function private.casino_wheel_win_chance(p_segments numeric[])
returns numeric
language sql
immutable
set search_path = ''
as $$
  select (select pg_catalog.count(*) filter (where m > 1) from pg_catalog.unnest(p_segments) m) * 100.0
    / pg_catalog.cardinality(p_segments);
$$;

-- 2. One history for three games -------------------------------------------------------------

alter table public.casino_demo_rounds
  drop constraint casino_demo_rounds_game_check,
  drop constraint casino_demo_rounds_multiplier_check,
  drop constraint casino_demo_rounds_check,
  drop constraint casino_demo_rounds_check1,
  alter column threshold drop not null,
  alter column roll_over drop not null,
  alter column result drop not null,
  add column rise_target numeric(20, 6) check (rise_target > 1),
  -- Shown rounded down to 2 decimals; the win is decided on the exact value.
  add column rise_stop numeric(20, 2) check (rise_stop >= 0),
  -- The edge the stop was worked out with, so the round can be checked after the edge changes.
  add column rise_edge numeric(20, 6) check (rise_edge >= 0 and rise_edge < 100),
  add column wheel_table_id bigint references public.casino_wheel_tables (id),
  add column wheel_segment integer check (wheel_segment >= 0),
  add constraint casino_demo_rounds_game_check check (game in ('roll', 'rise', 'wheel')),
  add constraint casino_demo_rounds_multiplier_check check (multiplier >= 0 and (game = 'wheel' or multiplier > 1)),
  add constraint casino_demo_rounds_game_shape check (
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
        -- The exact stop is at least the shown one and below it plus 0.01.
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
  );

-- 3. What every bet shares -------------------------------------------------------------------

-- Checks a bet before its game's own terms: the game is open, not too fast, the amount is a
-- decimal of at least casino.min_bet with up to 6 decimals, within the chips. Returns it.
create function private.casino_demo_bet(p_user uuid, p_game text, p_bet text, p_chips numeric)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  bet numeric;
begin
  if not private.casino_game_open(p_game) then
    raise exception '% is closed', case p_game when 'rise' then 'Crown Rise' when 'wheel' then 'Royal Wheel'
      else 'Crown Roll' end using errcode = 'PT409', hint = 'game_closed';
  end if;
  if (select pg_catalog.count(*) from public.casino_demo_rounds r
      where r.user_id = p_user and r.created_at > pg_catalog.now() - interval '1 second')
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
  if bet > p_chips then
    raise exception 'Not enough chips' using errcode = 'invalid_parameter_value', hint = 'not_enough_chips';
  end if;
  return bet;
end;
$$;

-- The next round of the player's demo pair, starting a first pair when they have none.
create function private.casino_demo_draw(p_user uuid, out seed_id bigint, out nonce bigint, out draw bigint)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from private.casino_seeds s
                 where s.user_id = p_user and s.space = 'demo' and s.revealed_at is null) then
    perform public.rotate_my_casino_seed('demo', pg_catalog.left(private.casino_random_hex(), 16));
  end if;
  select d.seed_id, d.nonce, d.draw into seed_id, nonce, draw from private.casino_take_draw(p_user, 'demo') d;
end;
$$;

-- 4. Crown Rise ------------------------------------------------------------------------------

create function private.casino_rise_min_target()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.greatest(1.01, pg_catalog.ceil(
    (100 - private.setting_numeric('casino.house_edge_percent'))
    / private.setting_numeric('casino.roll_max_win_chance_percent') * 100) / 100);
$$;

-- The target as a number, or an error when it is outside the allowed range.
create function private.casino_rise_target(p_target text)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  target numeric;
  low numeric := private.casino_rise_min_target();
  high numeric := private.setting_numeric('casino.max_multiplier');
begin
  begin
    target := p_target::numeric;
  exception when others then
    target := null;
  end;
  if target is null or target <> pg_catalog.round(target, 6) or target < low or target > high then
    raise exception 'The target is % to % with up to 6 decimals', pg_catalog.trim_scale(low),
      pg_catalog.trim_scale(high) using errcode = 'invalid_parameter_value', hint = 'target_out_of_range';
  end if;
  return target;
end;
$$;

-- What the Crown Rise screen shows before a bet.
create function public.get_casino_demo_rise_terms()
returns table (open boolean, house_edge text, min_target text, max_target text, default_target text, min_bet text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  edge numeric;
begin
  perform private.require_user();
  perform private.require_feature('casino_demo');
  edge := private.setting_numeric('casino.house_edge_percent');
  return query select private.casino_game_open('rise'), edge::text,
    pg_catalog.trim_scale(private.casino_rise_min_target())::text,
    private.setting_numeric('casino.max_multiplier')::text,
    -- The default pick has the owner's default chance (C2): 95 / 40 = 2.375.
    pg_catalog.trim_scale(pg_catalog.round(
      (100 - edge) / private.setting_numeric('casino.default_win_chance_percent'), 6))::text,
    private.setting_numeric('casino.min_bet')::text;
end;
$$;

-- One Crown Rise bet. p_bet and p_target are decimal strings. The same request id returns the
-- same round.
create function public.play_casino_demo_rise(p_bet text, p_target text, p_request_id uuid)
returns table (round_id bigint, stop text, target text, won boolean, payout text, chips text, win_chance text,
               seed_id bigint, nonce bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  account public.casino_demo_accounts;
  bet numeric;
  aim numeric;
  edge numeric;
  draw record;
  stop_at numeric;
  is_win boolean;
  pay numeric;
  chance numeric;
  new_round bigint;
  done public.casino_demo_rounds;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  account := private.casino_demo_account(me);

  select * into done from public.casino_demo_rounds r where r.user_id = me and r.request_id = p_request_id;
  if found then
    if done.game <> 'rise' then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return query select done.id, done.rise_stop::text, done.rise_target::text, done.won, done.payout::text,
      account.chips::text, done.win_chance::text, done.seed_id, done.nonce;
    return;
  end if;

  bet := private.casino_demo_bet(me, 'rise', p_bet, account.chips);
  aim := private.casino_rise_target(p_target);
  edge := private.setting_numeric('casino.house_edge_percent');

  select * into draw from private.casino_demo_draw(me);
  stop_at := private.casino_rise_stop(draw.draw, edge);
  is_win := private.casino_rise_wins(draw.draw, edge, aim);
  pay := case when is_win then pg_catalog.round(bet * aim, 6) else 0 end;
  chance := pg_catalog.round((100 - edge) / aim, 6);

  insert into public.casino_demo_rounds (user_id, game, seed_id, nonce, bet, win_chance, multiplier, won, payout,
    request_id, rise_target, rise_stop, rise_edge)
  values (me, 'rise', draw.seed_id, draw.nonce, bet, chance, aim, is_win, pay, p_request_id, aim, stop_at, edge)
  returning id into new_round;
  perform private.casino_demo_post(me, 'round', pay - bet, new_round, 'casino-demo-round:' || new_round::text);

  return query select new_round, stop_at::numeric(20, 2)::text, aim::numeric(20, 6)::text, is_win,
    pay::numeric(20, 6)::text, (account.chips + pay - bet)::numeric(20, 6)::text,
    chance::numeric(20, 6)::text, draw.seed_id, draw.nonce;
end;
$$;

-- 5. Royal Wheel -----------------------------------------------------------------------------

-- The wheel tables a bet may use now, in the order their segments are drawn.
create function public.get_casino_demo_wheel_terms()
returns table (open boolean, min_bet text, table_id bigint, segments text[], win_chance text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_user();
  perform private.require_feature('casino_demo');
  return query
    select private.casino_game_open('wheel'), private.setting_numeric('casino.min_bet')::text, w.id,
      (select pg_catalog.array_agg(pg_catalog.trim_scale(u.m)::text order by u.i)
       from pg_catalog.unnest(w.segments) with ordinality u(m, i)),
      pg_catalog.trim_scale(pg_catalog.round(private.casino_wheel_win_chance(w.segments), 6))::text
    from public.casino_wheel_tables w
    where w.active and private.casino_wheel_table_ok(w.segments)
    order by w.id;
end;
$$;

-- One Royal Wheel bet on a table. The same request id returns the same round.
create function public.play_casino_demo_wheel(p_bet text, p_table bigint, p_request_id uuid)
returns table (round_id bigint, segment integer, multiplier text, won boolean, payout text, chips text,
               seed_id bigint, nonce bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  account public.casino_demo_accounts;
  bet numeric;
  wheel public.casino_wheel_tables;
  draw record;
  landed integer;
  times numeric;
  pay numeric;
  new_round bigint;
  done public.casino_demo_rounds;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  account := private.casino_demo_account(me);

  select * into done from public.casino_demo_rounds r where r.user_id = me and r.request_id = p_request_id;
  if found then
    if done.game <> 'wheel' then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return query select done.id, done.wheel_segment, done.multiplier::text, done.won, done.payout::text,
      account.chips::text, done.seed_id, done.nonce;
    return;
  end if;

  bet := private.casino_demo_bet(me, 'wheel', p_bet, account.chips);
  select * into wheel from public.casino_wheel_tables w where w.id = p_table and w.active;
  if not found or not private.casino_wheel_table_ok(wheel.segments) then
    raise exception 'This wheel is not available' using errcode = 'invalid_parameter_value',
      hint = 'table_unavailable';
  end if;

  select * into draw from private.casino_demo_draw(me);
  landed := private.casino_wheel_segment(draw.draw, pg_catalog.cardinality(wheel.segments));
  times := wheel.segments[landed + 1];
  pay := pg_catalog.round(bet * times, 6);

  insert into public.casino_demo_rounds (user_id, game, seed_id, nonce, bet, win_chance, multiplier, won, payout,
    request_id, wheel_table_id, wheel_segment)
  values (me, 'wheel', draw.seed_id, draw.nonce, bet, pg_catalog.round(private.casino_wheel_win_chance(wheel.segments), 6),
    times, times > 1, pay, p_request_id, wheel.id, landed)
  returning id into new_round;
  perform private.casino_demo_post(me, 'round', pay - bet, new_round, 'casino-demo-round:' || new_round::text);

  return query select new_round, landed, times::numeric(20, 6)::text, times > 1, pay::numeric(20, 6)::text,
    (account.chips + pay - bet)::numeric(20, 6)::text, draw.seed_id, draw.nonce;
end;
$$;

-- 6. History with every game -----------------------------------------------------------------

drop function public.get_my_casino_demo_rounds(integer, bigint);

-- The caller's demo rounds, newest first, a page at a time, with what a player needs to check
-- each one: the pair's hash and client seed, the nonce, the server seed once revealed, and for
-- the Wheel the table's segments.
create function public.get_my_casino_demo_rounds(p_limit integer, p_before bigint default null)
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
    from public.casino_demo_rounds r
    join private.casino_seeds s on s.id = r.seed_id
    where r.user_id = auth.uid() and (p_before is null or r.id < p_before)
    order by r.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 100);
end;
$$;

-- Grants --------------------------------------------------------------------------------------

revoke all on table public.casino_wheel_tables from public, anon, authenticated, service_role;

revoke all on function private.casino_wheel_table_guard() from public, anon, authenticated, service_role;
revoke all on function private.casino_wheel_table_ok(numeric[]) from public, anon, authenticated, service_role;
revoke all on function private.casino_wheel_win_chance(numeric[]) from public, anon, authenticated, service_role;
revoke all on function private.casino_demo_bet(uuid, text, text, numeric) from public, anon, authenticated, service_role;
revoke all on function private.casino_demo_draw(uuid) from public, anon, authenticated, service_role;
revoke all on function private.casino_rise_min_target() from public, anon, authenticated, service_role;
revoke all on function private.casino_rise_target(text) from public, anon, authenticated, service_role;

revoke all on function public.get_casino_demo_rise_terms() from public, anon, authenticated, service_role;
revoke all on function public.play_casino_demo_rise(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_casino_demo_wheel_terms() from public, anon, authenticated, service_role;
revoke all on function public.play_casino_demo_wheel(text, bigint, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_my_casino_demo_rounds(integer, bigint) from public, anon, authenticated, service_role;

grant execute on function public.get_casino_demo_rise_terms() to authenticated;
grant execute on function public.play_casino_demo_rise(text, text, uuid) to authenticated;
grant execute on function public.get_casino_demo_wheel_terms() to authenticated;
grant execute on function public.play_casino_demo_wheel(text, bigint, uuid) to authenticated;
grant execute on function public.get_my_casino_demo_rounds(integer, bigint) to authenticated;
