-- Task 2.1 part D1: private trades open from a minimum level.
--
-- Approved by the owner with the task 2.1 plan (2026-12-22), question 8 (a), and on
-- 2026-12-23 how a lower level sees one: a locked card with no code.
--  - trades.min_level: null for a public trade, else silver, gold, platinum or diamond. Set
--    when the trade is created, so its code is never shown to everyone first.
--  - Joining checks the level the participation records, in the same transaction.
--  - Below the level, the trade card shows the trade locked, without its code or an amount
--    (someone who joined and later moved down still sees their trade).
--    Auto-participation passes over those subscribers without a notice for each trade, and
--    the new-trade notice, which carries the code, goes only to the levels that may join.
--  - The demo mirror keeps the trade, but hides its code below the level too.

alter table public.trades
  add column min_level text check (min_level in ('silver', 'gold', 'platinum', 'diamond'));

-- Joining, by code or automatically, refuses a level below the trade's.
create function private.check_trade_min_level()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  required text;
begin
  select t.min_level into required from public.trades t where t.id = new.trade_id;
  if required is not null and private.level_rank(new.level) < private.level_rank(required) then
    raise exception 'This trade is open from the % level', required
      using errcode = 'PT409', hint = 'below_level';
  end if;
  return new;
end;
$$;

create trigger check_min_level before insert on public.trade_participations
  for each row execute function private.check_trade_min_level();

-- A new trade and its code, to every account that may join it.
create or replace function private.notify_new_trade()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select p.id, 'trade.new',
    pg_catalog.jsonb_build_object('trade_id', new.id, 'code', new.code, 'instrument', new.instrument,
      'closes_at', new.entry_closes_at),
    'trade.new:' || new.id::text || ':' || p.id::text
  from public.profiles p
  where new.min_level is null
    or private.level_rank(private.user_level(p.id)) >= private.level_rank(new.min_level)
  on conflict (dedupe_key) do nothing;
  return new;
end;
$$;

drop function public.create_trade(
  text, text, timestamptz, timestamptz, text, text, text, text, text, boolean, boolean, text, text, uuid);

create function public.create_trade(
  p_instrument text,
  p_code text,
  p_entry_opens_at timestamptz,
  p_entry_closes_at timestamptz,
  p_cap text,
  p_min_per_user text,
  p_max_per_user text,
  p_stop_loss_level text,
  p_max_loss_percent text,
  p_allow_auto boolean,
  p_quota_exempt boolean,
  p_note_ar text,
  p_note_en text,
  p_request_id uuid,
  p_min_level text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  new_code text := pg_catalog.upper(pg_catalog.btrim(p_code));
  opens_at timestamptz := coalesce(p_entry_opens_at, pg_catalog.now());
  new_cap numeric(20, 6);
  min_amount numeric(20, 6);
  max_amount numeric(20, 6);
  level numeric(30, 10);
  loss_percent numeric(5, 2);
begin
  perform private.require_permission('trades.manage');
  if private.trade_action_seen(p_request_id, null, 'create') then
    return (select trade_id from public.trade_actions where request_id = p_request_id);
  end if;
  perform private.require_feature('trades');
  if private.setting_boolean('risk.kill_switch') then
    raise exception 'The kill switch is on: no new trades' using errcode = 'PT503';
  end if;

  if not exists (select 1 from public.instruments where key = p_instrument and is_enabled) then
    raise exception 'Unknown or disabled instrument: %', p_instrument using errcode = 'invalid_parameter_value';
  end if;
  if p_entry_closes_at is null or p_entry_closes_at <= pg_catalog.now() then
    raise exception 'Entry must close in the future' using errcode = 'invalid_parameter_value';
  end if;
  if p_entry_closes_at <= opens_at then
    raise exception 'Entry must close after it opens' using errcode = 'invalid_parameter_value';
  end if;
  if p_allow_auto is null or p_quota_exempt is null then
    raise exception 'Say whether auto-participation is allowed and whether the trade counts in the weekly quota'
      using errcode = 'invalid_parameter_value';
  end if;

  new_cap := private.parse_positive(p_cap, 'The cap', 6);
  min_amount := private.parse_positive(p_min_per_user, 'The minimum per user', 6);
  max_amount := private.parse_positive(p_max_per_user, 'The maximum per user', 6);
  if max_amount < min_amount then
    raise exception 'The maximum per user is below the minimum' using errcode = 'invalid_parameter_value';
  end if;
  if max_amount > new_cap then
    raise exception 'The maximum per user is above the cap' using errcode = 'invalid_parameter_value';
  end if;
  perform private.check_trade_size(new_cap);
  level := private.parse_positive(p_stop_loss_level, 'The stop-loss level', 10);
  loss_percent := private.parse_max_loss(p_max_loss_percent);
  if p_min_level is not null and p_min_level not in ('silver', 'gold', 'platinum', 'diamond') then
    raise exception 'A private trade is open from silver, gold, platinum or diamond' using errcode = 'invalid_parameter_value';
  end if;

  if new_code is null or new_code = '' then
    loop
      new_code := private.new_referral_code();
      exit when not exists (select 1 from public.trades t where t.code = new_code and t.status = 'open');
    end loop;
  elsif new_code !~ '^[A-Z0-9]{4,16}$' then
    raise exception 'A code is 4 to 16 letters and digits' using errcode = 'invalid_parameter_value';
  elsif exists (select 1 from public.trades t where t.code = new_code and t.status = 'open') then
    raise exception 'Another open trade uses this code' using errcode = 'unique_violation';
  end if;

  insert into public.trades (
    instrument, code, entry_opens_at, entry_closes_at, cap, min_per_user, max_per_user,
    stop_loss_level, max_loss_percent, allow_auto, quota_exempt, note_ar, note_en, created_by, min_level
  ) values (
    p_instrument, new_code, opens_at, p_entry_closes_at, new_cap, min_amount, max_amount,
    level, loss_percent, p_allow_auto, p_quota_exempt,
    nullif(pg_catalog.btrim(p_note_ar), ''), nullif(pg_catalog.btrim(p_note_en), ''),
    auth.uid(), p_min_level
  )
  returning * into trade;

  insert into public.trade_actions (request_id, trade_id, action, created_by)
  values (p_request_id, trade.id, 'create', auth.uid());
  perform private.audit('trade.create', 'trade', trade.id::text, null, pg_catalog.to_jsonb(trade), null);
  return trade.id;
end;
$$;

create or replace function private.run_auto_participation()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  member public.auto_participation;
  level text;
  quota integer;
  amount numeric(20, 6);
  reason text;
  done integer := 0;
begin
  if exists (select private.missing_settings('trades')) or private.setting_boolean('risk.kill_switch') then
    return 0;
  end if;

  -- Every trade due, locked in id order before any user: the order joins take.
  perform 1 from public.trades t
  where t.status = 'open' and t.allow_auto
    and t.entry_opens_at <= pg_catalog.now() and t.entry_closes_at > pg_catalog.now()
    and not exists (select 1 from public.trade_auto_runs r where r.trade_id = t.id)
  order by t.id
  for update;

  for trade in
    select * from public.trades t
    where t.status = 'open' and t.allow_auto
      and t.entry_opens_at <= pg_catalog.now() and t.entry_closes_at > pg_catalog.now()
      and not exists (select 1 from public.trade_auto_runs r where r.trade_id = t.id)
    order by t.id
  loop
    insert into public.trade_auto_runs (trade_id) values (trade.id);

    for member in
      select a.* from public.auto_participation a
      where a.enabled
        and (a.instruments is null or trade.instrument = any (a.instruments))
        -- A private trade passes over the levels below it, without a notice for each.
        and (trade.min_level is null
             or private.level_rank(private.user_level(a.user_id)) >= private.level_rank(trade.min_level))
        and not exists (select 1 from public.trade_participations p
                        where p.trade_id = trade.id and p.user_id = a.user_id)
      order by a.enabled_at, a.user_id
    loop
      reason := null;
      begin
        level := private.user_level(member.user_id);
        quota := case when trade.quota_exempt then null else private.level_weekly_trades(level) end;
        if quota is not null and private.quota_used(member.user_id) >= quota then
          reason := 'quota';
        else
          amount := least(
            pg_catalog.trunc(
              (select a.balance from public.ledger_accounts a
               where a.id = private.ledger_account('available', member.user_id)) * member.percent / 100, 6),
            private.allowed_amount(trade, member.user_id, level));
          if amount < trade.min_per_user then
            reason := case
              when trade.cap - coalesce((select sum(p.amount) from public.trade_participations p
                                         where p.trade_id = trade.id and p.status = 'active'), 0)
                   < trade.min_per_user then 'cap_full'
              else 'below_min'
            end;
          else
            perform private.join_trade_as(trade.id, member.user_id, amount, 'auto', null);
          end if;
        end if;
      exception when others then
        raise warning 'Auto-participation refused user % in trade %: %', member.user_id, trade.id, sqlerrm;
        reason := 'refused';
      end;

      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (
        member.user_id,
        case when reason is null then 'trade.auto_joined' else 'trade.auto_skipped' end,
        case when reason is null
          then pg_catalog.jsonb_build_object('trade_id', trade.id, 'amount', amount::text)
          else pg_catalog.jsonb_build_object('trade_id', trade.id, 'reason', reason)
        end,
        'trade-auto:' || trade.id::text || ':' || member.user_id::text
      )
      on conflict (dedupe_key) do nothing;
    end loop;
    done := done + 1;
  end loop;
  return done;
end;
$$;

-- Trades whose entry is open or about to open, newest first, with what this user may
-- still put in and what they already did.
drop function public.get_trade_cards();
create function public.get_trade_cards()
returns table (
  id bigint,
  instrument text,
  code text,
  phase text,
  entry_opens_at timestamptz,
  entry_closes_at timestamptz,
  cap text,
  remaining text,
  min_per_user text,
  max_per_user text,
  stop_loss_level text,
  max_loss_percent text,
  allow_auto boolean,
  quota_exempt boolean,
  note_ar text,
  note_en text,
  my_amount text,
  my_allowed text,
  min_level text,
  locked boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  my_level text := private.user_level(me);
begin
  return query
    select t.id, t.instrument,
      case when not lk.below or mine.amount is not null then t.code end, private.trade_phase(t),
      t.entry_opens_at, t.entry_closes_at,
      t.cap::text,
      greatest(0, t.cap - coalesce(j.joined, 0))::numeric(20, 6)::text,
      t.min_per_user::text, t.max_per_user::text,
      pg_catalog.rtrim(pg_catalog.rtrim(t.stop_loss_level::text, '0'), '.'),
      t.max_loss_percent::text, t.allow_auto, t.quota_exempt, t.note_ar, t.note_en,
      mine.amount::text,
      case when mine.amount is null and not lk.below
        then private.allowed_amount(t, me, my_level)::text end,
      t.min_level, lk.below and mine.amount is null
    from public.trades t
    cross join lateral (
      select t.min_level is not null and private.level_rank(my_level) < private.level_rank(t.min_level) as below
    ) lk
    left join lateral (
      select sum(p.amount) as joined from public.trade_participations p
      where p.trade_id = t.id and p.status = 'active'
    ) j on true
    left join public.trade_participations mine on mine.trade_id = t.id and mine.user_id = me
    where t.status = 'open' and t.entry_closes_at > pg_catalog.now()
    order by t.id desc;
end;
$$;

create or replace function public.get_demo_trade_cards()
returns table (
  id bigint,
  instrument text,
  code text,
  phase text,
  entry_opens_at timestamptz,
  entry_closes_at timestamptz,
  min_per_user text,
  max_per_user text,
  stop_loss_level text,
  max_loss_percent text,
  allow_auto boolean,
  note_ar text,
  note_en text,
  my_amount text,
  my_allowed text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.demo_accounts := private.demo_account(private.require_user());
begin
  return query
    select t.id, t.instrument,
      case when t.min_level is null
        or private.level_rank(private.user_level(account.user_id)) >= private.level_rank(t.min_level)
        then t.code end,
      private.trade_phase(t), t.entry_opens_at, t.entry_closes_at,
      t.min_per_user::text, t.max_per_user::text,
      pg_catalog.rtrim(pg_catalog.rtrim(t.stop_loss_level::text, '0'), '.'),
      t.max_loss_percent::text, t.allow_auto, t.note_ar, t.note_en,
      mine.amount::text,
      case when mine.amount is null then least(t.max_per_user, account.available)::text end
    from public.trades t
    left join public.demo_participations mine on mine.trade_id = t.id and mine.user_id = account.user_id
    where t.status = 'open' and t.entry_closes_at > pg_catalog.now()
    order by t.id desc;
end;
$$;

drop function public.admin_list_trades(bigint);
create function public.admin_list_trades(p_trade_id bigint default null)
returns table (
  id bigint,
  instrument text,
  code text,
  phase text,
  entry_opens_at timestamptz,
  entry_closes_at timestamptz,
  cap text,
  min_per_user text,
  max_per_user text,
  stop_loss_level text,
  max_loss_percent text,
  allow_auto boolean,
  quota_exempt boolean,
  note_ar text,
  note_en text,
  joined text,
  participants integer,
  created_at timestamptz,
  executed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  closed_at timestamptz,
  result_percent text,
  over_limit_reason text,
  result_note_ar text,
  result_note_en text,
  corrections integer,
  proofs integer,
  min_level text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('trades.manage');
  return query
    select t.id, t.instrument, t.code, private.trade_phase(t), t.entry_opens_at, t.entry_closes_at,
      t.cap::text, t.min_per_user::text, t.max_per_user::text,
      pg_catalog.rtrim(pg_catalog.rtrim(t.stop_loss_level::text, '0'), '.'),
      t.max_loss_percent::text, t.allow_auto, t.quota_exempt, t.note_ar, t.note_en,
      coalesce(j.joined, 0)::numeric(20, 6)::text, coalesce(j.participants, 0)::integer,
      t.created_at, t.executed_at, t.cancelled_at, t.cancel_reason,
      t.closed_at, private.trade_result_percent(t)::text, t.over_limit_reason,
      t.result_note_ar, t.result_note_en,
      (select count(*)::integer from public.trade_corrections c where c.trade_id = t.id),
      (select count(*)::integer from public.trade_proofs p where p.trade_id = t.id),
      t.min_level
    from public.trades t
    left join lateral (
      select sum(p.amount) as joined, count(*) as participants
      from public.trade_participations p
      where p.trade_id = t.id and p.status in ('active', 'closed')
    ) j on true
    where p_trade_id is null or t.id = p_trade_id
    order by t.id desc;
end;
$$;

revoke all on function private.check_trade_min_level() from public, anon, authenticated, service_role;
revoke all on function public.create_trade(
  text, text, timestamptz, timestamptz, text, text, text, text, text, boolean, boolean, text, text, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.get_trade_cards() from public, anon, authenticated, service_role;
revoke all on function public.admin_list_trades(bigint) from public, anon, authenticated, service_role;
grant execute on function public.create_trade(
  text, text, timestamptz, timestamptz, text, text, text, text, text, boolean, boolean, text, text, uuid, text)
  to authenticated;
grant execute on function public.get_trade_cards() to authenticated;
grant execute on function public.admin_list_trades(bigint) to authenticated;
