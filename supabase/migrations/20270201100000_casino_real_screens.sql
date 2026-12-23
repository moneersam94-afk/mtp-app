-- Casino 5c-5c: what the real-money casino screens read.
--
-- The game terms and the safety status were written for the demo and required the demo to be
-- ready. The real casino reads the same terms (one set of values serves both spaces), so they
-- now open when either space has all its values. The safety status gains the real session
-- result in USDT, kept apart from the demo chips: a session spans both spaces, the two
-- results never add up.

create or replace function public.get_casino_demo_roll_terms()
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
  -- Open when either space has all its values: the real casino reads the same terms.
  if pg_catalog.cardinality(array(select private.missing_settings('casino_real'))) > 0 then
    perform private.require_feature('casino_demo');
  end if;
  edge := private.setting_numeric('casino.house_edge_percent');
  top := private.setting_numeric('casino.max_multiplier');
  return query select private.casino_game_open('roll'), edge::text, top::text,
    pg_catalog.trim_scale(pg_catalog.ceil((100 - edge) / top * 100) / 100)::text,
    private.setting_numeric('casino.roll_max_win_chance_percent')::text,
    private.setting_numeric('casino.default_win_chance_percent')::text,
    private.setting_numeric('casino.min_bet')::text;
end;
$$;

create or replace function public.get_casino_demo_rise_terms()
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
  -- Open when either space has all its values: the real casino reads the same terms.
  if pg_catalog.cardinality(array(select private.missing_settings('casino_real'))) > 0 then
    perform private.require_feature('casino_demo');
  end if;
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

create or replace function public.get_casino_demo_wheel_terms()
returns table (open boolean, min_bet text, table_id bigint, segments text[], win_chance text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_user();
  -- Open when either space has all its values: the real casino reads the same terms.
  if pg_catalog.cardinality(array(select private.missing_settings('casino_real'))) > 0 then
    perform private.require_feature('casino_demo');
  end if;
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

-- A new result column changes the return type, so the function is dropped and made again.
drop function public.get_my_casino_safety();

create function public.get_my_casino_safety()
returns table (age_confirmed boolean, min_age integer, locked_kind text, locked_until timestamptz,
               locked_permanent boolean, can_reopen boolean, reopens_at timestamptz,
               session_minutes integer, session_pending_minutes integer, session_pending_removal boolean,
               session_pending_at timestamptz, reminder_minutes integer, reminder_default_minutes integer,
               reminder_pending_minutes integer, reminder_pending_at timestamptz,
               break_periods text[], exclusion_periods text[], raise_wait text,
               session_started_at timestamptz, session_result text, session_result_real text,
               reminder_due boolean,
               country_blocked boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  block public.casino_blocks;
  reopen public.casino_reopen_requests;
  limit_session record;
  limit_reminder record;
  cur_session public.casino_sessions;
  live boolean;
  need_age integer;
begin
  -- Open when either space has all its values: the real casino reads the same terms.
  if pg_catalog.cardinality(array(select private.missing_settings('casino_real'))) > 0 then
    perform private.require_feature('casino_demo');
  end if;
  need_age := private.setting_numeric('casino.min_age');
  block := private.casino_active_block(me);
  if block.id is not null then
    select * into reopen from public.casino_reopen_requests r where r.block_id = block.id;
  end if;
  limit_session := private.casino_limit(me, 'session_minutes');
  limit_reminder := private.casino_limit(me, 'reminder_minutes');
  select * into cur_session from public.casino_sessions s where s.user_id = me order by s.id desc limit 1;
  live := cur_session.id is not null
    and cur_session.last_bet_at > pg_catalog.now() - private.setting_duration('casino.session_gap');

  return query select
    exists (select 1 from public.casino_age_confirmations a where a.user_id = me and a.min_age >= need_age),
    need_age,
    block.kind, block.ends_at, block.id is not null and block.ends_at is null,
    coalesce(block.kind = 'exclusion' and block.ends_at <= pg_catalog.now() and reopen.block_id is null, false),
    reopen.effective_at,
    limit_session.minutes, limit_session.pending_minutes, limit_session.pending_removal, limit_session.pending_at,
    limit_reminder.minutes, private.casino_minutes(private.setting_duration('casino.reality_check_interval')),
    limit_reminder.pending_minutes, limit_reminder.pending_at,
    (select pg_catalog.array_agg(p order by p::interval)
     from pg_catalog.jsonb_array_elements_text(private.setting_value('casino.break_periods')) p
     where p <> 'permanent'),
    (select pg_catalog.array_agg(p order by p = 'permanent', case when p <> 'permanent' then p::interval end)
     from pg_catalog.jsonb_array_elements_text(private.setting_value('casino.exclusion_periods')) p),
    private.setting_value('casino.limit_raise_wait') #>> '{}',
    case when live then cur_session.started_at end,
    case when live then coalesce((select pg_catalog.sum(r.payout - r.bet) from public.casino_demo_rounds r
                                  where r.user_id = me and r.created_at >= cur_session.started_at), 0)::numeric(20, 6)::text end,
    -- The same session in real money, in USDT. Never added to the demo chips above.
    case when live then coalesce((select pg_catalog.sum(r.payout - r.bet) from public.casino_rounds r
                                  where r.user_id = me and r.created_at >= cur_session.started_at), 0)::numeric(20, 6)::text end,
    live and pg_catalog.now() >= cur_session.checked_at + pg_catalog.make_interval(mins => limit_reminder.minutes),
    private.request_country() <> ''
      and private.setting_value('casino.demo_blocked_countries') ? private.request_country();
end;
$$;

revoke all on function public.get_my_casino_safety() from public, anon, authenticated, service_role;
grant execute on function public.get_my_casino_safety() to authenticated;
