-- Step 5c-6: the casino admin (docs/rules/casino.md §9), for the demo casino. Approved by the owner
-- on 2026-12-22. The values are written through public.set_settings (settings.write, fresh code); the
-- game and kill switches already exist (5c-1). Added here:
-- 1. Wheel tables: the owner adds a table (it must return exactly 100 - edge percent, no segment above
--    the max multiplier) and switches tables on or off. A table never changes once written.
-- 2. What the admin page reads: the switches, the wheel tables, the actions log, and per game and
--    period (UTC today, this UTC month, all time) the demo rounds, players, bets, payouts, the house
--    result and the actual return.
-- Suspicion flags and reserve monitoring come with real money (5c-5).

-- 1. Wheel tables ----------------------------------------------------------------------------

alter table public.casino_actions drop constraint casino_actions_action_check;
alter table public.casino_actions add constraint casino_actions_action_check
  check (action in ('kill_on', 'kill_off', 'game_on', 'game_off', 'wheel_add', 'wheel_on', 'wheel_off'));

create trigger audit after insert or update or delete on public.casino_wheel_tables
  for each row execute function private.audit_row_change('id');

-- Adds a wheel table, switched on. Returns its id; the same request again returns the same id.
create function public.admin_add_casino_wheel_table(p_segments text[], p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen public.casino_actions;
  segments numeric[];
  new_id bigint;
begin
  perform private.casino_admin_check(p_reason, p_request_id);
  select * into seen from public.casino_actions a where a.request_id = p_request_id;
  if found then
    if seen.action <> 'wheel_add' then
      raise exception 'This request id was already used for something else' using errcode = 'PT409';
    end if;
    return (seen.detail ->> 'table_id')::bigint;
  end if;

  if p_segments is null or pg_catalog.cardinality(p_segments) not between 2 and 100
     or pg_catalog.array_ndims(p_segments) <> 1
     or exists (select 1 from pg_catalog.unnest(p_segments) s
                where s is null or s !~ '^(0|[1-9][0-9]{0,6})(\.[0-9]{1,6})?$') then
    raise exception 'A wheel has 2 to 100 segments, each a multiplier like 0, 1.5 or 2.375'
      using errcode = 'invalid_parameter_value', hint = 'wheel_segments';
  end if;
  segments := p_segments::numeric[];
  if not private.casino_wheel_table_ok(segments) then
    raise exception 'A wheel returns exactly % percent, has a segment above 1x and none above %x',
      100 - private.setting_numeric('casino.house_edge_percent'), private.setting_numeric('casino.max_multiplier')
      using errcode = 'invalid_parameter_value', hint = 'wheel_invalid';
  end if;

  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  insert into public.casino_wheel_tables (segments) values (segments) returning id into new_id;
  perform private.casino_record('wheel_add', null,
    pg_catalog.jsonb_build_object('table_id', new_id, 'segments', p_segments), p_reason, p_request_id);
  return new_id;
end;
$$;

-- Switches a wheel table on or off. A table that no longer matches the house edge cannot come back on.
create function public.admin_set_casino_wheel_table(p_table bigint, p_on boolean, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  wheel public.casino_wheel_tables;
begin
  perform private.casino_admin_check(p_reason, p_request_id);
  if p_on is null then
    raise exception 'On or off is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into wheel from public.casino_wheel_tables w where w.id = p_table for update;
  if not found then
    raise exception 'Unknown wheel table: %', p_table using errcode = 'invalid_parameter_value';
  end if;
  if not private.casino_record(case when p_on then 'wheel_on' else 'wheel_off' end, null,
    pg_catalog.jsonb_build_object('table_id', p_table), p_reason, p_request_id)
  then
    return;
  end if;
  if p_on and not private.casino_wheel_table_ok(wheel.segments) then
    raise exception 'This wheel does not match the current house edge or max multiplier'
      using errcode = 'invalid_parameter_value', hint = 'wheel_invalid';
  end if;
  perform pg_catalog.set_config('app.audit_reason', p_reason, true);
  update public.casino_wheel_tables w set active = p_on where w.id = p_table;
end;
$$;

-- 2. What the admin page reads ---------------------------------------------------------------

create function public.admin_get_casino_state()
returns table (kill_on boolean, global_kill_on boolean, missing_demo text[], missing_real text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('casino.manage');
  return query select
    (select s.kill_on from public.casino_state s where s.id),
    coalesce((private.setting_value('risk.kill_switch') #>> '{}')::boolean, false),
    array(select private.missing_settings('casino_demo')),
    array(select private.missing_settings('casino_real'));
end;
$$;

create function public.admin_get_casino_games()
returns table (key text, enabled boolean, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('casino.manage');
  return query select g.key, g.enabled, g.updated_at from public.casino_games g
    order by array_position(array['roll', 'rise', 'wheel'], g.key), g.key;
end;
$$;

-- Every wheel table, newest first. usable: on, and still matching the house edge and max multiplier.
create function public.admin_get_casino_wheel_tables()
returns table (id bigint, segments text[], active boolean, usable boolean, win_chance text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('casino.manage');
  return query select w.id,
    (select pg_catalog.array_agg(pg_catalog.trim_scale(m)::text order by o)
     from pg_catalog.unnest(w.segments) with ordinality as x(m, o)),
    w.active, w.active and private.casino_wheel_table_ok(w.segments),
    pg_catalog.trim_scale(pg_catalog.round(private.casino_wheel_win_chance(w.segments), 6))::text,
    w.created_at
  from public.casino_wheel_tables w
  order by w.id desc;
end;
$$;

create index casino_demo_rounds_created on public.casino_demo_rounds (created_at);

-- Demo rounds per game and period, in UTC. house_net is what the virtual house kept (bets - payouts);
-- rtp_percent is payouts / bets, null without bets.
create function public.admin_get_casino_demo_stats()
returns table (game text, period text, rounds bigint, players bigint, bet_total text, paid_total text,
               house_net text, rtp_percent text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  day_start timestamptz := pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC');
  month_start timestamptz := pg_catalog.date_trunc('month', pg_catalog.now(), 'UTC');
begin
  perform private.require_permission('casino.manage');
  return query
    select g.key, p.period, pg_catalog.count(r.id), pg_catalog.count(distinct r.user_id),
      coalesce(pg_catalog.sum(r.bet), 0)::numeric(20, 6)::text,
      coalesce(pg_catalog.sum(r.payout), 0)::numeric(20, 6)::text,
      coalesce(pg_catalog.sum(r.bet - r.payout), 0)::numeric(20, 6)::text,
      pg_catalog.trim_scale(pg_catalog.round(pg_catalog.sum(r.payout) * 100 / nullif(pg_catalog.sum(r.bet), 0), 4))::text
    from public.casino_games g
    cross join (values ('today', day_start, 1), ('month', month_start, 2), ('all', '-infinity'::timestamptz, 3))
      as p(period, since, ord)
    left join public.casino_demo_rounds r on r.game = g.key and r.created_at >= p.since
    group by g.key, p.period, p.ord
    order by array_position(array['roll', 'rise', 'wheel'], g.key), g.key, p.ord;
end;
$$;

-- The casino actions log, newest first, a page at a time.
create function public.admin_get_casino_actions(p_limit integer, p_before bigint default null)
returns table (id bigint, action text, game text, detail jsonb, reason text, actor_username text,
               created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('casino.manage');
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'The limit is 1 to 100' using errcode = 'invalid_parameter_value';
  end if;
  return query select a.id, a.action, a.game, a.detail, a.reason,
      (select p.username from public.profiles p where p.id = a.actor), a.created_at
    from public.casino_actions a
    where p_before is null or a.id < p_before
    order by a.id desc
    limit p_limit;
end;
$$;

-- Grants --------------------------------------------------------------------------------------

revoke all on function public.admin_add_casino_wheel_table(text[], text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_casino_wheel_table(bigint, boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_state() from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_games() from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_wheel_tables() from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_demo_stats() from public, anon, authenticated, service_role;
revoke all on function public.admin_get_casino_actions(integer, bigint) from public, anon, authenticated, service_role;

grant execute on function public.admin_add_casino_wheel_table(text[], text, uuid) to authenticated;
grant execute on function public.admin_set_casino_wheel_table(bigint, boolean, text, uuid) to authenticated;
grant execute on function public.admin_get_casino_state() to authenticated;
grant execute on function public.admin_get_casino_games() to authenticated;
grant execute on function public.admin_get_casino_wheel_tables() to authenticated;
grant execute on function public.admin_get_casino_demo_stats() to authenticated;
grant execute on function public.admin_get_casino_actions(integer, bigint) to authenticated;
