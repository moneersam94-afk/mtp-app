-- Redesign step 9c-1: demo trading competitions, and their prizes. Decisions approved by the
-- owner (2026-12-11):
--  1. The admin builds each competition: a title and description in Arabic and English, a
--     window in UTC, the starting balance everyone gets, the least number of trades to be
--     ranked, the last moment to join late, a prize for each place and an optional monthly
--     repeat. A draft can be changed freely; publishing needs a fresh two-factor code.
--  2. Publishing reserves every prize from the monthly marketing budget, by the challenges'
--     rules (step 7b), and is refused when it does not fit. One competition runs at a time:
--     two published windows never overlap.
--  3. Joining opens a competition account inside the demo engine: virtual money only, the
--     same markets and values as personal demo trading, pending orders included, and no
--     reset. Each position, order and demo movement names its book: the personal account
--     (no entry) or one competition entry.
--  4. The board ranks by return on the starting balance, open positions valued at the
--     engine's latest price, so it moves every minute. A trade is a position opened in the
--     competition account; fewer than the least number means not ranked yet. Ties: more
--     trades first, then who joined first. People are shown by username and picture, with
--     their level and rank. Inside the app only.
--  5. When the window ends, pending orders are cancelled, open positions are closed at the
--     engine's latest price, and the result is fixed. The admin reviews the winners (a flag
--     shows who shares a device with another account), may exclude one with a reason (the
--     next moves up), and pays with a fresh two-factor code. Prizes go from the marketing
--     budget to available, or to pending_rewards for 14 days when the identity is not
--     approved yet, as with challenges. A place nobody earned pays nothing.
--  6. A repeating competition that has ended gets its next copy a month later, as a draft,
--     and the admins are told: publishing stays a decision with a fresh code.

insert into public.permissions (key, description) values
  ('competitions.manage', 'Create, publish and cancel demo competitions, review their winners and pay them. Publishing and paying need a fresh two-factor code.');

insert into public.ledger_transaction_types (key, description, category) values
  ('competition_prize', 'A competition prize from the marketing budget.', 'challenge_reward'),
  ('competition_prize_release', 'A pending competition prize released once the identity is approved.', 'challenge_reward'),
  ('competition_prize_cancel', 'A pending competition prize cancelled back to the marketing budget.', 'challenge_reward');

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('competition.ended', 'demo', false, true),
  ('competition.won', 'money', true, true),
  ('competition.prize_pending', 'money', true, true),
  ('competition.prize_released', 'money', true, true),
  ('competition.prize_cancelled', 'money', true, true),
  ('admin.competition_review', 'admin', true, true),
  ('admin.competition_repeated', 'admin', true, true);
alter table public.notification_events enable trigger guard;

-- Competitions ------------------------------------------------------------------------------

create table public.competitions (
  id bigint generated always as identity primary key,
  title_ar text not null check (pg_catalog.char_length(pg_catalog.btrim(title_ar)) between 3 and 80),
  title_en text not null check (pg_catalog.char_length(pg_catalog.btrim(title_en)) between 3 and 80),
  description_ar text not null default '' check (pg_catalog.char_length(description_ar) <= 500),
  description_en text not null default '' check (pg_catalog.char_length(description_en) <= 500),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  -- Joining stays open until here; the start itself means no late joining.
  join_until timestamptz not null,
  start_balance numeric(20, 6) not null check (start_balance > 0),
  min_trades integer not null check (min_trades between 0 and 1000),
  repeats_monthly boolean not null default false,
  -- ended: fixed, waiting for the admin's review. paid: reviewed, prizes awarded.
  status text not null default 'draft' check (status in ('draft', 'published', 'cancelled', 'ended', 'paid')),
  repeated_from bigint unique references public.competitions (id),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  published_at timestamptz,
  ended_at timestamptz,
  paid_at timestamptz,
  check (ends_at > starts_at),
  check (join_until >= starts_at and join_until <= ends_at),
  check ((status in ('ended', 'paid')) = (ended_at is not null)),
  check ((status = 'paid') = (paid_at is not null))
);
alter table public.competitions enable row level security;

-- The prize of each place, set with the draft.
create table public.competition_places (
  competition_id bigint not null references public.competitions (id),
  place smallint not null check (place between 1 and 50),
  amount numeric(20, 6) not null check (amount > 0),
  primary key (competition_id, place)
);
alter table public.competition_places enable row level security;

-- Every admin request, once: a repeated request changes nothing.
create table public.competition_actions (
  request_id uuid primary key,
  competition_id bigint not null references public.competitions (id),
  action text not null check (action in ('save', 'publish', 'cancel', 'exclude', 'include', 'pay')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.competition_actions enable row level security;

-- One person's competition account. The balances move only with demo movements that name
-- this entry; the result is fixed when the competition ends.
create table public.competition_entries (
  id bigint generated always as identity primary key,
  competition_id bigint not null references public.competitions (id),
  user_id uuid not null references public.demo_accounts (user_id),
  available numeric(20, 6) not null check (available >= 0),
  in_trades numeric(20, 6) not null check (in_trades >= 0),
  joined_at timestamptz not null default pg_catalog.now(),
  final_balance numeric(20, 6),
  trades integer,
  excluded_at timestamptz,
  exclude_reason text,
  unique (competition_id, user_id),
  check ((final_balance is null) = (trades is null)),
  check ((excluded_at is null) = (exclude_reason is null))
);
alter table public.competition_entries enable row level security;
create index competition_entries_user on public.competition_entries (user_id);

-- A competition's money and dates never change once it is published, and nothing is deleted.
create function private.guard_competition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Competitions are never deleted' using errcode = 'restrict_violation';
  end if;
  if old.status <> 'draft'
    and (to_jsonb(new) - 'status' - 'updated_at' - 'published_at' - 'ended_at' - 'paid_at')
      is distinct from (to_jsonb(old) - 'status' - 'updated_at' - 'published_at' - 'ended_at' - 'paid_at')
  then
    raise exception 'Only a draft competition can be changed' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
create trigger guard before update or delete on public.competitions
  for each row execute function private.guard_competition();
create trigger guard_truncate before truncate on public.competitions
  for each statement execute function private.guard_competition();

-- The places change only with their draft.
create function private.guard_competition_places()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'TRUNCATE' or exists (
    select 1 from public.competitions c
    where c.id = coalesce(new.competition_id, old.competition_id) and c.status <> 'draft')
  then
    raise exception 'The prizes change only with a draft' using errcode = 'restrict_violation';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger guard before insert or update or delete on public.competition_places
  for each row execute function private.guard_competition_places();
create trigger guard_truncate before truncate on public.competition_places
  for each statement execute function private.guard_competition_places();

-- An entry is never deleted, and its result, once fixed, stays.
create function private.guard_competition_entry()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Competition entries are never deleted' using errcode = 'restrict_violation';
  end if;
  if (new.id, new.competition_id, new.user_id, new.joined_at)
     is distinct from (old.id, old.competition_id, old.user_id, old.joined_at)
    or (old.final_balance is not null
        and (new.final_balance, new.trades, new.available, new.in_trades)
          is distinct from (old.final_balance, old.trades, old.available, old.in_trades))
  then
    raise exception 'A competition entry keeps its owner and its fixed result' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
create trigger guard before update or delete on public.competition_entries
  for each row execute function private.guard_competition_entry();
create trigger guard_truncate before truncate on public.competition_entries
  for each statement execute function private.guard_competition_entry();

-- The demo engine learns books --------------------------------------------------------------

alter table public.demo_positions add column competition_entry_id bigint references public.competition_entries (id);
alter table public.demo_orders add column competition_entry_id bigint references public.competition_entries (id);
alter table public.demo_transactions add column competition_entry_id bigint references public.competition_entries (id);
create index demo_positions_entry on public.demo_positions (competition_entry_id) where competition_entry_id is not null;
create index demo_orders_entry on public.demo_orders (competition_entry_id) where competition_entry_id is not null;
create index demo_transactions_entry on public.demo_transactions (competition_entry_id) where competition_entry_id is not null;

alter table public.demo_positions drop constraint demo_positions_close_reason_check;
alter table public.demo_positions add constraint demo_positions_close_reason_check
  check (close_reason in ('manual', 'stop_loss', 'take_profit', 'stop_out', 'reset', 'competition_end'));
alter table public.demo_position_closes drop constraint demo_position_closes_reason_check;
alter table public.demo_position_closes add constraint demo_position_closes_reason_check
  check (reason in ('manual', 'stop_loss', 'take_profit', 'stop_out', 'reset', 'competition_end'));

alter table public.demo_transactions drop constraint demo_transactions_kind_check;
alter table public.demo_transactions drop constraint demo_transactions_link_check;
alter table public.demo_transactions add constraint demo_transactions_kind_check
  check (kind in ('start', 'reset', 'join', 'refund', 'result', 'correction', 'open', 'close',
    'order', 'order_cancel', 'competition_start'));
alter table public.demo_transactions add constraint demo_transactions_link_check
  check (
    (kind in ('start', 'reset') and participation_id is null and position_id is null and order_id is null
        and competition_entry_id is null)
    or (kind in ('join', 'refund', 'result', 'correction') and participation_id is not null
        and position_id is null and order_id is null and competition_entry_id is null)
    or (kind in ('open', 'close') and position_id is not null and participation_id is null and order_id is null)
    or (kind in ('order', 'order_cancel') and order_id is not null and participation_id is null
        and position_id is null)
    or (kind = 'competition_start' and competition_entry_id is not null and participation_id is null
        and position_id is null and order_id is null)
  );

-- A position's book is one of its terms.
create or replace function private.guard_demo_position()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.user_id, new.symbol, new.side, new.leverage, new.initial_margin, new.entry_price,
      new.spread_percent, new.stop_out_percent, new.stop_out_price, new.request_id, new.opened_at,
      new.order_id, new.competition_entry_id)
    is distinct from
     (old.user_id, old.symbol, old.side, old.leverage, old.initial_margin, old.entry_price,
      old.spread_percent, old.stop_out_percent, old.stop_out_price, old.request_id, old.opened_at,
      old.order_id, old.competition_entry_id)
  then
    raise exception 'The terms of a demo position never change' using errcode = 'restrict_violation';
  end if;
  if old.status = 'closed' and (to_jsonb(new) - 'note') is distinct from (to_jsonb(old) - 'note') then
    raise exception 'A closed demo position stays closed' using errcode = 'restrict_violation';
  end if;
  if new.margin > old.margin or new.size > old.size then
    raise exception 'A demo position only shrinks' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;


-- Posts a position movement on the position's own book; the same event twice is posted once.
create or replace function private.demo_post_position(
  p_user uuid,
  p_kind text,
  p_available numeric,
  p_in_trades numeric,
  p_position bigint,
  p_dedupe text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  posted bigint;
  entry_id bigint := (select q.competition_entry_id from public.demo_positions q where q.id = p_position);
begin
  insert into public.demo_transactions (
    user_id, kind, available_change, in_trades_change, house_change, position_id, competition_entry_id, dedupe_key
  ) values (
    p_user, p_kind, p_available, p_in_trades, -(p_available + p_in_trades), p_position, entry_id, p_dedupe
  )
  on conflict (dedupe_key) do nothing
  returning id into posted;
  if posted is not null then
    perform private.demo_book_move(p_user, entry_id, p_available, p_in_trades);
  end if;
  return posted;
end;
$$;

-- Posts an order movement on the order's own book; the same event twice is posted once.
create or replace function private.demo_post_order(
  p_user uuid,
  p_kind text,
  p_available numeric,
  p_in_trades numeric,
  p_order bigint,
  p_dedupe text
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  posted bigint;
  entry_id bigint := (select o.competition_entry_id from public.demo_orders o where o.id = p_order);
begin
  insert into public.demo_transactions (
    user_id, kind, available_change, in_trades_change, house_change, order_id, competition_entry_id, dedupe_key
  ) values (
    p_user, p_kind, p_available, p_in_trades, -(p_available + p_in_trades), p_order, entry_id, p_dedupe
  )
  on conflict (dedupe_key) do nothing
  returning id into posted;
  if posted is not null then
    perform private.demo_book_move(p_user, entry_id, p_available, p_in_trades);
  end if;
  return posted;
end;
$$;

-- Moves the balances of one book: the personal account, or a competition entry.
create function private.demo_book_move(p_user uuid, p_entry bigint, p_available numeric, p_in_trades numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_entry is null then
    update public.demo_accounts a
    set available = a.available + p_available, in_trades = a.in_trades + p_in_trades
    where a.user_id = p_user;
  else
    update public.competition_entries e
    set available = e.available + p_available, in_trades = e.in_trades + p_in_trades
    where e.id = p_entry and e.user_id = p_user;
    if not found then
      raise exception 'This competition entry is not this person''s' using errcode = 'restrict_violation';
    end if;
  end if;
end;
$$;

-- Until when a book trades: never ends for the personal account, the window's end for an entry.
create function private.demo_book_ends(p_entry bigint)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_entry is null then 'infinity'::timestamptz
    else (select c.ends_at from public.competition_entries e
          join public.competitions c on c.id = e.competition_id where e.id = p_entry) end
$$;

-- Open positions and pending orders of one book.
drop function private.demo_slots_used(uuid);
create function private.demo_slots_used(p_user uuid, p_entry bigint default null)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select ((select count(*) from public.demo_positions q
           where q.user_id = p_user and q.status = 'open' and q.competition_entry_id is not distinct from p_entry)
        + (select count(*) from public.demo_orders o
           where o.user_id = p_user and o.status = 'pending' and o.competition_entry_id is not distinct from p_entry))::integer;
$$;

-- The caller's entry in a competition that is trading now, locked. Raises otherwise.
create function private.competition_trading_entry(p_user uuid, p_competition bigint)
returns public.competition_entries
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry public.competition_entries;
  comp public.competitions;
begin
  select * into comp from public.competitions c where c.id = p_competition;
  select * into entry from public.competition_entries e
  where e.competition_id = p_competition and e.user_id = p_user
  for update;
  if not found then
    raise exception 'Join the competition first' using errcode = 'PT409', hint = 'competition_not_joined';
  end if;
  if comp.status <> 'published' or pg_catalog.now() < comp.starts_at or pg_catalog.now() >= comp.ends_at then
    raise exception 'The competition is not trading now' using errcode = 'PT409', hint = 'competition_closed';
  end if;
  return entry;
end;
$$;

-- Raises when a position or order belongs to a competition that stopped trading.
create function private.demo_book_live(p_entry bigint)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_entry is not null and pg_catalog.now() >= private.demo_book_ends(p_entry) then
    raise exception 'The competition is over' using errcode = 'PT409', hint = 'competition_closed';
  end if;
end;
$$;

-- What the demo balances owe to their history, book by book. Empty when everything agrees.
create or replace function private.demo_problems()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.format('Demo balances of %s do not match their history', a.user_id)
  from public.demo_accounts a
  left join lateral (
    select coalesce(sum(x.available_change), 0) as available, coalesce(sum(x.in_trades_change), 0) as in_trades
    from public.demo_transactions x where x.user_id = a.user_id and x.competition_entry_id is null
  ) s on true
  where s.available <> a.available or s.in_trades <> a.in_trades
  union all
  select pg_catalog.format('Demo in-trades of %s do not match the running participations, positions and orders', a.user_id)
  from public.demo_accounts a
  where a.in_trades <> coalesce((select sum(p.amount) from public.demo_participations p
                                 where p.user_id = a.user_id and p.status = 'active'), 0)
                     + coalesce((select sum(q.margin) from public.demo_positions q
                                 where q.user_id = a.user_id and q.status = 'open' and q.competition_entry_id is null), 0)
                     + coalesce((select sum(o.margin) from public.demo_orders o
                                 where o.user_id = a.user_id and o.status = 'pending' and o.competition_entry_id is null), 0)
  union all
  select pg_catalog.format('Competition entry %s does not match its history', e.id)
  from public.competition_entries e
  left join lateral (
    select coalesce(sum(x.available_change), 0) as available, coalesce(sum(x.in_trades_change), 0) as in_trades
    from public.demo_transactions x where x.competition_entry_id = e.id
  ) s on true
  where s.available <> e.available or s.in_trades <> e.in_trades
  union all
  select pg_catalog.format('Competition entry %s in-trades do not match its positions and orders', e.id)
  from public.competition_entries e
  where e.in_trades <> coalesce((select sum(q.margin) from public.demo_positions q
                                 where q.competition_entry_id = e.id and q.status = 'open'), 0)
                     + coalesce((select sum(o.margin) from public.demo_orders o
                                 where o.competition_entry_id = e.id and o.status = 'pending'), 0)
  union all
  select pg_catalog.format('Demo movement %s is not on its position''s or order''s book', x.id)
  from public.demo_transactions x
  left join public.demo_positions q on q.id = x.position_id
  left join public.demo_orders o on o.id = x.order_id
  where (x.position_id is not null and q.competition_entry_id is distinct from x.competition_entry_id)
     or (x.order_id is not null and o.competition_entry_id is distinct from x.competition_entry_id)
  union all
  select pg_catalog.format('Demo position %s does not match its closes', q.id)
  from public.demo_positions q
  where q.margin + coalesce((select sum(c.margin) from public.demo_position_closes c where c.position_id = q.id), 0)
        <> q.initial_margin;
$$;

-- Opening and placing on a book -------------------------------------------------------------

drop function public.demo_open_position(uuid, text, text, text, integer, text, text, text, uuid);
create function public.demo_open_position(
  p_user uuid,
  p_symbol text,
  p_side text,
  p_margin text,
  p_leverage integer,
  p_stop_loss text,
  p_take_profit text,
  p_price text,
  p_request_id uuid,
  -- The competition whose account trades; null for the personal account.
  p_competition bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.demo_accounts;
  instrument public.demo_instruments;
  mid numeric := private.parse_price(p_price, 'The price');
  new_margin numeric;
  entry numeric(30, 10);
  new_size numeric(36, 12);
  stop_out numeric := private.setting_numeric('demo.stop_out_percent');
  stop_out_at numeric(30, 10);
  new_stop_loss numeric;
  new_take_profit numeric;
  existing public.demo_positions;
  new_id bigint;
  book public.competition_entries;
  free numeric;
begin
  if p_user is null or p_request_id is null then
    raise exception 'A person and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  perform private.require_feature('demo_trading');
  account := private.demo_account(p_user);

  select * into existing from public.demo_positions q where q.request_id = p_request_id;
  if found then
    if existing.user_id <> p_user then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return existing.id;
  end if;
  free := account.available;
  if p_competition is not null then
    book := private.competition_trading_entry(p_user, p_competition);
    free := book.available;
  end if;

  select * into instrument from public.demo_instruments i where i.symbol = p_symbol;
  if not found or not instrument.enabled then
    raise exception 'This instrument is not open for demo trading' using errcode = 'PT409',
      hint = 'instrument_closed';
  end if;
  if p_side is null or p_side not in ('buy', 'sell') then
    raise exception 'The side is buy or sell' using errcode = 'invalid_parameter_value';
  end if;
  if p_leverage is null or p_leverage < 1 or p_leverage > instrument.max_leverage then
    raise exception 'The leverage is from 1 to %', instrument.max_leverage using errcode = 'invalid_parameter_value',
      hint = 'bad_leverage';
  end if;
  new_margin := private.parse_positive(p_margin, 'The margin', 6);
  if new_margin < instrument.min_margin then
    raise exception 'The margin is at least %', instrument.min_margin using errcode = 'invalid_parameter_value',
      hint = 'below_min';
  end if;
  if new_margin > instrument.max_margin then
    raise exception 'The margin is at most %', instrument.max_margin using errcode = 'invalid_parameter_value',
      hint = 'above_max';
  end if;
  if new_margin > free then
    raise exception 'Not enough free demo balance' using errcode = 'PT409', hint = 'not_enough';
  end if;
  -- Pending orders count with open positions (owner's decision, step 9b-2).
  if private.demo_slots_used(p_user, book.id) >= private.setting_numeric('demo.max_open_positions') then
    raise exception 'Too many open demo positions' using errcode = 'PT409', hint = 'too_many';
  end if;

  entry := private.demo_side_price(mid, instrument.spread_percent, p_side = 'buy');
  new_size := pg_catalog.trunc(new_margin * p_leverage / entry, 12);
  if new_size <= 0 then
    raise exception 'This margin is too small for this price' using errcode = 'invalid_parameter_value',
      hint = 'below_min';
  end if;
  -- Where what is left of the margin falls to demo.stop_out_percent.
  stop_out_at := case when p_side = 'buy'
    then greatest(entry - new_margin * (1 - stop_out / 100) / new_size, 0.0000000001)
    else entry + new_margin * (1 - stop_out / 100) / new_size end;

  new_stop_loss := case when nullif(p_stop_loss, '') is null then null else private.parse_price(p_stop_loss, 'The stop-loss') end;
  new_take_profit := case when nullif(p_take_profit, '') is null then null else private.parse_price(p_take_profit, 'The take-profit') end;
  if (p_side = 'buy' and (new_stop_loss >= mid or new_take_profit <= mid))
    or (p_side = 'sell' and (new_stop_loss <= mid or new_take_profit >= mid))
  then
    raise exception 'The stop-loss and take-profit must be on their side of the price'
      using errcode = 'invalid_parameter_value', hint = 'bad_levels';
  end if;

  insert into public.demo_positions (
    user_id, symbol, side, leverage, initial_margin, margin, size, entry_price, spread_percent,
    stop_out_percent, stop_out_price, stop_loss, take_profit, request_id, competition_entry_id
  ) values (
    p_user, p_symbol, p_side, p_leverage, new_margin, new_margin, new_size, entry, instrument.spread_percent,
    stop_out, stop_out_at, new_stop_loss, new_take_profit, p_request_id, book.id
  )
  returning id into new_id;

  perform private.demo_post_position(p_user, 'open', -new_margin, new_margin, new_id,
    'demo-open:' || new_id::text);

  insert into public.demo_markets (symbol, price, price_at) values (p_symbol, mid, pg_catalog.now())
  on conflict (symbol) do update set price = excluded.price, price_at = excluded.price_at;
  return new_id;
end;
$$;


drop function public.demo_place_order(uuid, text, text, text, text, text, integer, text, text, text, uuid);
create function public.demo_place_order(
  p_user uuid,
  p_symbol text,
  p_side text,
  p_order_type text,
  p_level text,
  p_margin text,
  p_leverage integer,
  p_stop_loss text,
  p_take_profit text,
  p_price text,
  p_request_id uuid,
  -- The competition whose account trades; null for the personal account.
  p_competition bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.demo_accounts;
  instrument public.demo_instruments;
  mid numeric := private.parse_price(p_price, 'The price');
  side_price numeric;
  new_level numeric(30, 10);
  new_margin numeric;
  new_stop_loss numeric;
  new_take_profit numeric;
  days numeric;
  existing public.demo_orders;
  new_id bigint;
  book public.competition_entries;
  free numeric;
begin
  if p_user is null or p_request_id is null then
    raise exception 'A person and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  perform private.require_feature('demo_trading');
  perform private.require_feature('demo_orders');
  account := private.demo_account(p_user);

  select * into existing from public.demo_orders o where o.request_id = p_request_id;
  if found then
    if existing.user_id <> p_user then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return existing.id;
  end if;
  free := account.available;
  if p_competition is not null then
    book := private.competition_trading_entry(p_user, p_competition);
    free := book.available;
  end if;

  select * into instrument from public.demo_instruments i where i.symbol = p_symbol;
  if not found or not instrument.enabled then
    raise exception 'This instrument is not open for demo trading' using errcode = 'PT409',
      hint = 'instrument_closed';
  end if;
  if p_side is null or p_side not in ('buy', 'sell') then
    raise exception 'The side is buy or sell' using errcode = 'invalid_parameter_value';
  end if;
  if p_order_type is null or p_order_type not in ('limit', 'stop') then
    raise exception 'The order is a limit or a stop' using errcode = 'invalid_parameter_value';
  end if;
  if p_leverage is null or p_leverage < 1 or p_leverage > instrument.max_leverage then
    raise exception 'The leverage is from 1 to %', instrument.max_leverage using errcode = 'invalid_parameter_value',
      hint = 'bad_leverage';
  end if;
  new_margin := private.parse_positive(p_margin, 'The margin', 6);
  if new_margin < instrument.min_margin then
    raise exception 'The margin is at least %', instrument.min_margin using errcode = 'invalid_parameter_value',
      hint = 'below_min';
  end if;
  if new_margin > instrument.max_margin then
    raise exception 'The margin is at most %', instrument.max_margin using errcode = 'invalid_parameter_value',
      hint = 'above_max';
  end if;
  if new_margin > free then
    raise exception 'Not enough free demo balance' using errcode = 'PT409', hint = 'not_enough';
  end if;
  if private.demo_slots_used(p_user, book.id) >= private.setting_numeric('demo.max_open_positions') then
    raise exception 'Too many open demo positions and orders' using errcode = 'PT409', hint = 'too_many';
  end if;

  new_level := private.parse_price(p_level, 'The order price');
  side_price := private.demo_side_price(mid, instrument.spread_percent, p_side = 'buy');
  if (p_side = 'buy' and p_order_type = 'limit' and new_level >= side_price)
    or (p_side = 'buy' and p_order_type = 'stop' and new_level <= side_price)
    or (p_side = 'sell' and p_order_type = 'limit' and new_level <= side_price)
    or (p_side = 'sell' and p_order_type = 'stop' and new_level >= side_price)
  then
    raise exception 'This order price would fill now: use a market order, or the other kind'
      using errcode = 'invalid_parameter_value', hint = 'bad_level';
  end if;

  new_stop_loss := case when nullif(p_stop_loss, '') is null then null else private.parse_price(p_stop_loss, 'The stop-loss') end;
  new_take_profit := case when nullif(p_take_profit, '') is null then null else private.parse_price(p_take_profit, 'The take-profit') end;
  if (p_side = 'buy' and (new_stop_loss >= new_level or new_take_profit <= new_level))
    or (p_side = 'sell' and (new_stop_loss <= new_level or new_take_profit >= new_level))
  then
    raise exception 'The stop-loss and take-profit must be on their side of the order price'
      using errcode = 'invalid_parameter_value', hint = 'bad_levels';
  end if;

  -- Unlimited: the order waits until cancelled.
  days := case when private.setting_is_unlimited('demo.pending_order_days') then null
    else private.setting_numeric('demo.pending_order_days') end;
  insert into public.demo_orders (
    user_id, symbol, side, order_type, level, leverage, margin, spread_percent, stop_out_percent,
    stop_loss, take_profit, request_id, expires_at, competition_entry_id
  ) values (
    p_user, p_symbol, p_side, p_order_type, new_level, p_leverage, new_margin, instrument.spread_percent,
    private.setting_numeric('demo.stop_out_percent'), new_stop_loss, new_take_profit, p_request_id,
    case when days is null then null else pg_catalog.now() + pg_catalog.make_interval(days => days::integer) end,
    book.id
  )
  returning id into new_id;

  perform private.demo_post_order(p_user, 'order', -new_margin, new_margin, new_id,
    'demo-order:' || new_id::text);

  insert into public.demo_markets (symbol, price, price_at) values (p_symbol, mid, pg_catalog.now())
  on conflict (symbol) do update set price = excluded.price, price_at = excluded.price_at;
  return new_id;
end;
$$;


-- A filled order's position stays on the order's book.
create or replace function private.demo_fill_order(p_order public.demo_orders, p_entry numeric, p_levels_at timestamptz)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry numeric(30, 10) := pg_catalog.round(p_entry, 10);
  new_size numeric(36, 12) := pg_catalog.trunc(p_order.margin * p_order.leverage / pg_catalog.round(p_entry, 10), 12);
  stop_out_at numeric(30, 10);
  new_id bigint;
begin
  if new_size <= 0 then
    -- Too small to be a position at this price: the margin goes back instead.
    perform private.demo_end_order(p_order, 'cancelled');
    return null;
  end if;
  stop_out_at := case when p_order.side = 'buy'
    then greatest(entry - p_order.margin * (1 - p_order.stop_out_percent / 100) / new_size, 0.0000000001)
    else entry + p_order.margin * (1 - p_order.stop_out_percent / 100) / new_size end;

  update public.demo_orders o set status = 'filled', ended_at = pg_catalog.now() where o.id = p_order.id;
  insert into public.demo_positions (
    user_id, symbol, side, leverage, initial_margin, margin, size, entry_price, spread_percent,
    stop_out_percent, stop_out_price, stop_loss, take_profit, levels_at, request_id, order_id,
    competition_entry_id
  ) values (
    p_order.user_id, p_order.symbol, p_order.side, p_order.leverage, p_order.margin, p_order.margin,
    new_size, entry, p_order.spread_percent, p_order.stop_out_percent, stop_out_at,
    p_order.stop_loss, p_order.take_profit, p_levels_at, gen_random_uuid(), p_order.id,
    p_order.competition_entry_id
  )
  returning id into new_id;

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (
    p_order.user_id, 'demo.order_filled',
    pg_catalog.jsonb_build_object('order_id', p_order.id, 'position_id', new_id,
      'instrument', p_order.symbol, 'price', entry::text),
    'demo-order-filled:' || p_order.id::text
  )
  on conflict (dedupe_key) do nothing;
  return new_id;
end;
$$;


create or replace function public.demo_close_position(
  p_user uuid,
  p_position bigint,
  p_symbol text,
  p_percent text,
  p_price text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  mid numeric := private.parse_price(p_price, 'The price');
  percent numeric;
  held public.demo_positions;
  done_id bigint;
begin
  if p_user is null or p_request_id is null then
    raise exception 'A person and a request id are required' using errcode = 'invalid_parameter_value';
  end if;
  select c.id into done_id from public.demo_position_closes c
  join public.demo_positions q on q.id = c.position_id
  where c.request_id = p_request_id and q.user_id = p_user;
  if found then
    return done_id;
  end if;

  percent := private.parse_positive(p_percent, 'The percent', 2);
  if percent > 100 then
    raise exception 'The percent is at most 100' using errcode = 'invalid_parameter_value';
  end if;
  perform private.demo_account(p_user);
  select * into held from public.demo_positions q
  where q.id = p_position and q.user_id = p_user
  for update;
  if not found or held.status <> 'open' then
    raise exception 'No open demo position with this id' using errcode = 'PT409', hint = 'position_closed';
  end if;
  -- A competition's positions stop with its window; the end closes them.
  perform private.demo_book_live(held.competition_entry_id);
  -- The price must be this position's market.
  if p_symbol is distinct from held.symbol then
    raise exception 'The price is not for this position''s instrument' using errcode = 'invalid_parameter_value';
  end if;
  done_id := private.demo_close_part(held, percent,
    private.demo_side_price(mid, held.spread_percent, held.side = 'sell'), 'manual', p_request_id);

  insert into public.demo_markets (symbol, price, price_at) values (held.symbol, mid, pg_catalog.now())
  on conflict (symbol) do update set price = excluded.price, price_at = excluded.price_at;
  return done_id;
end;
$$;


create or replace function public.set_my_demo_position_levels(p_position bigint, p_stop_loss text, p_take_profit text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  held public.demo_positions;
  new_stop_loss numeric;
  new_take_profit numeric;
begin
  perform private.demo_account(me);
  select * into held from public.demo_positions q where q.id = p_position and q.user_id = me for update;
  if not found or held.status <> 'open' then
    raise exception 'No open demo position with this id' using errcode = 'PT409', hint = 'position_closed';
  end if;
  perform private.demo_book_live(held.competition_entry_id);
  new_stop_loss := case when nullif(p_stop_loss, '') is null then null else private.parse_price(p_stop_loss, 'The stop-loss') end;
  new_take_profit := case when nullif(p_take_profit, '') is null then null else private.parse_price(p_take_profit, 'The take-profit') end;
  if (held.side = 'buy' and new_stop_loss >= new_take_profit) or (held.side = 'sell' and new_stop_loss <= new_take_profit) then
    raise exception 'The stop-loss and take-profit must be on their side of the price'
      using errcode = 'invalid_parameter_value', hint = 'bad_levels';
  end if;
  update public.demo_positions q
  set stop_loss = new_stop_loss, take_profit = new_take_profit, levels_at = pg_catalog.now()
  where q.id = held.id;
end;
$$;



-- A competition's book stops with its window: later prices do not touch it.
create or replace function public.demo_apply_market(p_symbol text, p_price text, p_candles jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  latest numeric := private.parse_price(p_price, 'The price');
  market public.demo_markets;
  candle jsonb;
  opened timestamptz;
  candle_open numeric;
  candle_high numeric;
  candle_low numeric;
  held public.demo_positions;
  waiting public.demo_orders;
  closed integer := 0;
begin
  if not exists (select 1 from public.demo_instruments i where i.symbol = p_symbol) then
    raise exception 'Unknown demo instrument: %', p_symbol using errcode = 'invalid_parameter_value';
  end if;
  if pg_catalog.jsonb_typeof(coalesce(p_candles, '[]'::jsonb)) <> 'array' then
    raise exception 'Candles must be a list' using errcode = 'invalid_parameter_value';
  end if;

  insert into public.demo_markets (symbol, price, price_at) values (p_symbol, latest, pg_catalog.now())
  on conflict (symbol) do nothing;
  select * into market from public.demo_markets m where m.symbol = p_symbol for update;

  for candle in
    select item from pg_catalog.jsonb_array_elements(coalesce(p_candles, '[]'::jsonb)) item
    order by (item ->> 't')::bigint
  loop
    opened := pg_catalog.to_timestamp((candle ->> 't')::bigint / 1000.0);
    continue when market.candle_through is not null and opened <= market.candle_through;
    -- A candle still running is not checked as a candle; the latest price covers it.
    continue when opened + interval '1 minute' > pg_catalog.now();
    candle_open := private.parse_price(candle ->> 'o', 'A candle''s open');
    candle_high := private.parse_price(candle ->> 'h', 'A candle''s high');
    candle_low := private.parse_price(candle ->> 'l', 'A candle''s low');
    if candle_low > candle_high or candle_open > candle_high or candle_open < candle_low then
      raise exception 'A candle''s prices do not fit together' using errcode = 'invalid_parameter_value';
    end if;
    -- Pending orders placed before this candle opened, and not expired by then. A position
    -- they open counts candles from the next one.
    for waiting in
      select * from public.demo_orders o
      where o.symbol = p_symbol and o.status = 'pending' and o.placed_at <= opened
        and (o.expires_at is null or opened < o.expires_at)
        and opened < private.demo_book_ends(o.competition_entry_id)
      order by o.id
      for update
    loop
      if private.demo_check_order(waiting, candle_open, candle_high, candle_low, opened + interval '1 minute') then
        closed := closed + 1;
      end if;
    end loop;
    for held in
      select * from public.demo_positions q
      where q.symbol = p_symbol and q.status = 'open' and q.levels_at <= opened
        and opened < private.demo_book_ends(q.competition_entry_id)
      order by q.id
      for update
    loop
      if private.demo_check_position(held, candle_open, candle_high, candle_low) then
        closed := closed + 1;
      end if;
    end loop;
    market.candle_through := opened;
  end loop;

  -- Orders whose time ran out give their margin back.
  for waiting in
    select * from public.demo_orders o
    where o.symbol = p_symbol and o.status = 'pending' and o.expires_at <= pg_catalog.now()
    order by o.id
    for update
  loop
    perform private.demo_end_order(waiting, 'expired');
  end loop;

  -- The latest price, as a candle of one price: orders first, then positions.
  for waiting in
    select * from public.demo_orders o
    where o.symbol = p_symbol and o.status = 'pending'
      and pg_catalog.now() < private.demo_book_ends(o.competition_entry_id)
    order by o.id
    for update
  loop
    if private.demo_check_order(waiting, latest, latest, latest, pg_catalog.now()) then
      closed := closed + 1;
    end if;
  end loop;
  for held in
    select * from public.demo_positions q
    where q.symbol = p_symbol and q.status = 'open'
      and pg_catalog.now() < private.demo_book_ends(q.competition_entry_id)
    order by q.id
    for update
  loop
    if private.demo_check_position(held, latest, latest, latest) then
      closed := closed + 1;
    end if;
  end loop;

  update public.demo_markets m
  set price = latest, price_at = pg_catalog.now(), candle_through = market.candle_through
  where m.symbol = p_symbol;
  return closed;
end;
$$;


-- The personal account's screens show the personal book only --------------------------------

drop function public.get_my_demo_positions();
create function public.get_my_demo_positions(p_competition bigint default null)
returns table (
  id bigint,
  symbol text,
  side text,
  leverage integer,
  initial_margin text,
  margin text,
  size text,
  entry_price text,
  stop_out_price text,
  stop_loss text,
  take_profit text,
  status text,
  close_reason text,
  opened_at timestamptz,
  closed_at timestamptz,
  market_price text,
  market_price_at timestamptz,
  open_pnl text,
  closed_pnl text,
  note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  -- The competition's book, or the personal one.
  book bigint := (select e.id from public.competition_entries e
                  where e.competition_id = p_competition and e.user_id = me);
begin
  if p_competition is not null and book is null then
    return;
  end if;
  return query
    select q.id, q.symbol, q.side, q.leverage, q.initial_margin::text, q.margin::text, q.size::text,
      q.entry_price::text, q.stop_out_price::text, q.stop_loss::text, q.take_profit::text,
      q.status, q.close_reason, q.opened_at, q.closed_at,
      m.price::text, m.price_at,
      case when q.status = 'open' and m.price is not null then
        private.demo_pnl(q.side, q.entry_price,
          private.demo_side_price(m.price, q.spread_percent, q.side = 'sell'), q.size, q.margin)::numeric(20, 6)::text
      end,
      coalesce((select sum(c.pnl) from public.demo_position_closes c where c.position_id = q.id), 0)::numeric(20, 6)::text,
      q.note
    from public.demo_positions q
    left join public.demo_markets m on m.symbol = q.symbol
    where q.user_id = me and q.competition_entry_id is not distinct from book
      and (q.status = 'open' or q.id in (
        select r.id from public.demo_positions r
        where r.user_id = me and r.status = 'closed' and r.competition_entry_id is not distinct from book
        order by r.closed_at desc, r.id desc
        limit 20))
    order by (q.status = 'open') desc, coalesce(q.closed_at, q.opened_at) desc, q.id desc;
end;
$$;


drop function public.get_my_demo_orders();
create function public.get_my_demo_orders(p_competition bigint default null)
returns table (
  id bigint,
  symbol text,
  side text,
  order_type text,
  level text,
  leverage integer,
  margin text,
  stop_loss text,
  take_profit text,
  status text,
  placed_at timestamptz,
  expires_at timestamptz,
  ended_at timestamptz,
  position_id bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  -- The competition's book, or the personal one.
  book bigint := (select e.id from public.competition_entries e
                  where e.competition_id = p_competition and e.user_id = me);
begin
  if p_competition is not null and book is null then
    return;
  end if;
  return query
    select o.id, o.symbol, o.side, o.order_type, o.level::text, o.leverage, o.margin::text,
      o.stop_loss::text, o.take_profit::text, o.status, o.placed_at, o.expires_at, o.ended_at,
      (select q.id from public.demo_positions q where q.order_id = o.id)
    from public.demo_orders o
    where o.user_id = me and o.competition_entry_id is not distinct from book
      and (o.status = 'pending' or o.id in (
        select r.id from public.demo_orders r
        where r.user_id = me and r.status <> 'pending' and r.competition_entry_id is not distinct from book
        order by r.ended_at desc, r.id desc
        limit 20))
    order by (o.status = 'pending') desc, coalesce(o.ended_at, o.placed_at) desc, o.id desc;
end;
$$;


create or replace function public.get_my_demo_stats()
returns table (
  period_started_at timestamptz,
  start_balance text,
  closed_count integer,
  wins integer,
  losses integer,
  win_rate text,
  total_pnl text,
  best text,
  worst text,
  max_drawdown_percent text,
  curve jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  account public.demo_accounts;
  began bigint;
  base numeric;
  running numeric;
  peak numeric;
  drop_percent numeric := 0;
  points jsonb := '[]'::jsonb;
  step record;
  results numeric[];
begin
  select * into account from public.demo_accounts a where a.user_id = me;
  if not found then
    return;
  end if;
  select max(x.id) into began from public.demo_transactions x
  where x.user_id = me and x.kind in ('start', 'reset');
  -- Balances come from the movements, so the balance right after the period began is the
  -- sum of every movement up to the one that began it.
  base := coalesce((select sum(x.available_change + x.in_trades_change) from public.demo_transactions x
    where x.user_id = me and x.competition_entry_id is null and x.id <= began), 0);
  running := base;
  peak := base;
  points := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'at', account.period_started_at, 'balance', base::numeric(20, 6)::text));
  for step in
    select x.created_at, x.available_change + x.in_trades_change as change
    from public.demo_transactions x
    where x.user_id = me and x.competition_entry_id is null and x.kind = 'close' and x.id > began
    order by x.id
  loop
    running := running + step.change;
    if running > peak then
      peak := running;
    elsif peak > 0 and (peak - running) / peak * 100 > drop_percent then
      drop_percent := (peak - running) / peak * 100;
    end if;
    points := points || pg_catalog.jsonb_build_object('at', step.created_at,
      'balance', running::numeric(20, 6)::text);
  end loop;

  -- A position counts in the period its last close fell in; its result is all of its closes.
  select coalesce(array_agg(r.result order by r.id), '{}') into results
  from (
    select q.id, (select sum(c.pnl) from public.demo_position_closes c where c.position_id = q.id) as result
    from public.demo_positions q
    where q.user_id = me and q.competition_entry_id is null and q.status = 'closed' and q.close_reason <> 'reset'
      and exists (select 1 from public.demo_transactions x
                  where x.position_id = q.id and x.kind = 'close' and x.id > began)
  ) r;

  return query
    select account.period_started_at,
      base::numeric(20, 6)::text,
      pg_catalog.cardinality(results),
      (select count(*)::integer from pg_catalog.unnest(results) v where v > 0),
      (select count(*)::integer from pg_catalog.unnest(results) v where v < 0),
      case when pg_catalog.cardinality(results) = 0 then null
        else pg_catalog.round((select count(*) from pg_catalog.unnest(results) v where v > 0)::numeric * 100
          / pg_catalog.cardinality(results), 2)::text end,
      coalesce((select sum(v) from pg_catalog.unnest(results) v), 0)::numeric(20, 6)::text,
      (select max(v) from pg_catalog.unnest(results) v)::numeric(20, 6)::text,
      (select min(v) from pg_catalog.unnest(results) v)::numeric(20, 6)::text,
      pg_catalog.round(drop_percent, 2)::text,
      points;
end;
$$;


create or replace function public.get_my_demo_history(p_limit integer, p_before bigint default null)
returns table (
  id bigint,
  kind text,
  available_change text,
  in_trades_change text,
  total_change text,
  instrument text,
  code text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Ask for 1 to 100 movements' using errcode = 'invalid_parameter_value';
  end if;
  return query
    select x.id, x.kind, x.available_change::text, x.in_trades_change::text,
      (x.available_change + x.in_trades_change)::numeric(20, 6)::text,
      coalesce(t.instrument, q.symbol, o.symbol), t.code, x.created_at
    from public.demo_transactions x
    left join public.demo_participations p on p.id = x.participation_id
    left join public.trades t on t.id = p.trade_id
    left join public.demo_positions q on q.id = x.position_id
    left join public.demo_orders o on o.id = x.order_id
    where x.user_id = me and x.competition_entry_id is null and (p_before is null or x.id < p_before)
    order by x.id desc
    limit p_limit;
end;
$$;


create or replace function public.get_my_demo_wallet()
returns table (
  available text,
  in_trades text,
  total text,
  starting_balance text,
  period_started_at timestamptz,
  period_result text,
  next_reset_at timestamptz,
  performance_fee text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.demo_accounts := private.demo_account(private.require_user());
begin
  return query
    select account.available::text, account.in_trades::text,
      (account.available + account.in_trades)::numeric(20, 6)::text,
      private.setting_numeric('demo.starting_balance')::numeric(20, 6)::text,
      account.period_started_at,
      coalesce((select sum(x.available_change + x.in_trades_change) from public.demo_transactions x
                where x.user_id = account.user_id and x.competition_entry_id is null
                  and x.kind in ('result', 'correction', 'close')
                  and x.created_at >= account.period_started_at), 0)::numeric(20, 6)::text,
      private.demo_next_reset(account),
      private.setting_numeric('demo.performance_fee')::text;
end;
$$;


create or replace function public.reset_my_demo(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  account public.demo_accounts;
  dedupe text := 'demo-reset:' || p_request_id::text;
  owner_id uuid;
  held public.demo_positions;
  waiting public.demo_orders;
  latest numeric;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  account := private.demo_account(me);
  select x.user_id into owner_id from public.demo_transactions x where x.dedupe_key = dedupe;
  if found then
    if owner_id <> me then
      raise exception 'This request id was already used' using errcode = 'invalid_parameter_value';
    end if;
    return;
  end if;
  if pg_catalog.now() < private.demo_next_reset(account) then
    raise exception 'The demo balance can be reset from %', private.demo_next_reset(account)
      using errcode = 'PT409', hint = 'reset_too_soon';
  end if;
  -- Pending orders are cancelled first, so their margin is back before the reset.
  for waiting in
    select * from public.demo_orders o
    where o.user_id = me and o.status = 'pending' and o.competition_entry_id is null order by o.id for update
  loop
    perform private.demo_end_order(waiting, 'cancelled');
  end loop;
  for held in
    select * from public.demo_positions q
    where q.user_id = me and q.status = 'open' and q.competition_entry_id is null order by q.id for update
  loop
    select m.price into latest from public.demo_markets m where m.symbol = held.symbol;
    perform private.demo_close_part(held, 100,
      case when latest is null then held.entry_price
        else private.demo_side_price(latest, held.spread_percent, held.side = 'sell') end,
      'reset', null);
  end loop;
  select * into account from public.demo_accounts a where a.user_id = me;
  perform private.demo_post(me, 'reset',
    private.setting_numeric('demo.starting_balance') - account.available, 0, null, dedupe);
  update public.demo_accounts a
  set period_started_at = pg_catalog.now(), last_reset_at = pg_catalog.now()
  where a.user_id = me;
end;
$$;


-- Standings ---------------------------------------------------------------------------------

-- What an entry is worth: its balances, plus open positions at the engine's latest price
-- (the price that would close them). Once fixed, the fixed result.
create function private.competition_entry_value(p_entry public.competition_entries)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_entry.final_balance, (p_entry.available + p_entry.in_trades + coalesce((
    select sum(case when m.price is null then 0 else private.demo_pnl(q.side, q.entry_price,
      private.demo_side_price(m.price, q.spread_percent, q.side = 'sell'), q.size, q.margin) end)
    from public.demo_positions q
    left join public.demo_markets m on m.symbol = q.symbol
    where q.competition_entry_id = p_entry.id and q.status = 'open'), 0)))::numeric(20, 6)
$$;

-- Every entry of a competition, ranked. A place goes only to entries with enough trades
-- that are not excluded; ties go to more trades, then to who joined first.
create function private.competition_standings(p_competition bigint)
returns table (
  entry_id bigint,
  user_id uuid,
  value numeric,
  return_percent numeric,
  trades integer,
  qualified boolean,
  excluded boolean,
  place integer,
  joined_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with scored as (
    select e.id, e.user_id, private.competition_entry_value(e) as value,
      coalesce(e.trades, (select count(*)::integer from public.demo_positions q where q.competition_entry_id = e.id)) as trades,
      e.excluded_at is not null as excluded, e.joined_at, c.start_balance, c.min_trades
    from public.competition_entries e
    join public.competitions c on c.id = e.competition_id
    where e.competition_id = p_competition
  ),
  ranked as (
    select s.*, (s.value - s.start_balance) / s.start_balance * 100 as return_percent,
      s.trades >= s.min_trades as qualified
    from scored s
  )
  select r.id, r.user_id, r.value, r.return_percent, r.trades, r.qualified, r.excluded,
    case when r.qualified and not r.excluded then
      (pg_catalog.row_number() over (partition by (r.qualified and not r.excluded)
        order by r.return_percent desc, r.trades desc, r.joined_at, r.id))::integer
    end,
    r.joined_at
  from ranked r
  order by (r.qualified and not r.excluded) desc, r.return_percent desc, r.trades desc, r.joined_at, r.id
$$;

-- The marketing budget learns competitions --------------------------------------------------

-- Every prize a board awards: one row per place, at most one per person per board.
create table public.leaderboard_prizes (
  id bigint generated always as identity primary key,
  board text not null check (board in ('competition')),
  board_id bigint not null,
  place smallint not null check (place between 1 and 50),
  user_id uuid not null references public.profiles (id),
  amount numeric(20, 6) not null check (amount > 0),
  status text not null check (status in ('paid', 'pending', 'released', 'cancelled')),
  awarded_at timestamptz not null default pg_catalog.now(),
  transaction_id bigint not null references public.ledger_transactions (id),
  expires_at timestamptz,
  settled_at timestamptz,
  settle_transaction_id bigint references public.ledger_transactions (id),
  cancel_reason text,
  cancel_request_id uuid unique,
  unique (board, board_id, place),
  unique (board, board_id, user_id),
  check ((status = 'pending') = (expires_at is not null and settled_at is null)),
  check ((status in ('released', 'cancelled')) = (settled_at is not null and settle_transaction_id is not null)),
  check ((status = 'cancelled') = (cancel_reason is not null))
);
alter table public.leaderboard_prizes enable row level security;
create index leaderboard_prizes_pending on public.leaderboard_prizes (user_id) where status = 'pending';
create index leaderboard_prizes_month on public.leaderboard_prizes (awarded_at);

-- A prize changes only from pending, and only to released or cancelled.
create function private.guard_leaderboard_prizes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Prizes are never deleted' using errcode = 'restrict_violation';
  end if;
  if (new.id, new.board, new.board_id, new.place, new.user_id, new.amount, new.awarded_at, new.transaction_id)
    is distinct from (old.id, old.board, old.board_id, old.place, old.user_id, old.amount, old.awarded_at, old.transaction_id)
    or old.status <> 'pending' or new.status not in ('released', 'cancelled')
  then
    raise exception 'A prize changes only from pending to released or cancelled'
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
create trigger guard before update or delete on public.leaderboard_prizes
  for each row execute function private.guard_leaderboard_prizes();
create trigger guard_truncate before truncate on public.leaderboard_prizes
  for each statement execute function private.guard_leaderboard_prizes();

-- What prizes awarded this month took from the budget: challenges and boards.
create or replace function private.marketing_spent_this_month()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select (coalesce((select pg_catalog.sum(p.amount) from public.challenge_prizes p
                    where p.status <> 'cancelled' and p.awarded_at >= private.marketing_month_start()), 0)
        + coalesce((select pg_catalog.sum(p.amount) from public.leaderboard_prizes p
                    where p.status <> 'cancelled' and p.awarded_at >= private.marketing_month_start()), 0))::numeric(20, 6)
$$;

-- What a competition may still pay: every prize while it is published or waiting for its
-- review, nothing once paid or cancelled.
create function private.competition_left_to_pay(p_id bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case when c.status in ('published', 'ended') then
    coalesce((select pg_catalog.sum(l.amount) from public.competition_places l where l.competition_id = c.id), 0)
    else 0 end::numeric(20, 6)
  from public.competitions c where c.id = p_id
$$;

-- What running challenges (other than p_except) and competitions may still pay.
create or replace function private.marketing_reserved(p_except bigint default null)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select (coalesce((select pg_catalog.sum(private.challenge_left_to_pay(c.id)) from public.challenges c
                    where c.status in ('published', 'paused') and c.ends_at > pg_catalog.now()
                      and c.id is distinct from p_except), 0)
        + coalesce((select pg_catalog.sum(private.competition_left_to_pay(c.id)) from public.competitions c
                    where c.status in ('published', 'ended')), 0))::numeric(20, 6)
$$;

-- Prizes ------------------------------------------------------------------------------------

-- Releases a pending prize to available, once the identity is approved.
create function private.release_leaderboard_prize(p_prize public.leaderboard_prizes)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tx bigint;
begin
  tx := private.post_transaction('competition_prize_release', 'leaderboard-prize-release:' || p_prize.id,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_rewards', p_prize.user_id),
        'amount', p_prize.amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('available', p_prize.user_id),
        'amount', (-p_prize.amount)::text)),
    null, 'leaderboard_prize', p_prize.id::text);
  update public.leaderboard_prizes set status = 'released', settled_at = pg_catalog.now(),
    settle_transaction_id = tx, expires_at = null
  where id = p_prize.id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_prize.user_id, 'competition.prize_released',
    pg_catalog.jsonb_build_object('competition_id', p_prize.board_id, 'amount', p_prize.amount::text),
    'competition.prize_released:' || p_prize.id)
  on conflict (dedupe_key) do nothing;
end;
$$;

-- Cancels a pending prize back to the marketing budget.
create function private.cancel_leaderboard_prize(p_prize public.leaderboard_prizes, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tx bigint;
begin
  tx := private.post_transaction('competition_prize_cancel', 'leaderboard-prize-cancel:' || p_prize.id,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', private.ledger_account('pending_rewards', p_prize.user_id),
        'amount', p_prize.amount::text),
      pg_catalog.jsonb_build_object('account', private.ledger_account('marketing_budget'),
        'amount', (-p_prize.amount)::text)),
    p_reason, 'leaderboard_prize', p_prize.id::text);
  update public.leaderboard_prizes set status = 'cancelled', settled_at = pg_catalog.now(),
    settle_transaction_id = tx, expires_at = null, cancel_reason = p_reason, cancel_request_id = p_request_id
  where id = p_prize.id;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_prize.user_id, 'competition.prize_cancelled',
    pg_catalog.jsonb_build_object('competition_id', p_prize.board_id, 'amount', p_prize.amount::text,
      'reason', case when p_request_id is null then 'expired' else 'cancelled' end),
    'competition.prize_cancelled:' || p_prize.id)
  on conflict (dedupe_key) do nothing;
end;
$$;

-- The moment an identity is approved, its pending board prizes are released.
create function private.release_leaderboard_prizes_on_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  prize public.leaderboard_prizes;
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    for prize in select * from public.leaderboard_prizes p
      where p.user_id = new.user_id and p.status = 'pending' and p.expires_at > pg_catalog.now()
      order by p.id for update
    loop
      perform private.release_leaderboard_prize(prize);
    end loop;
  end if;
  return new;
end;
$$;
create trigger release_leaderboard_prizes after insert or update of status on public.kyc_status
  for each row execute function private.release_leaderboard_prizes_on_approval();

-- Ending ------------------------------------------------------------------------------------

-- Closes a book: pending orders cancelled, open positions closed at the engine's latest price.
create function private.competition_close_book(p_entry bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  waiting public.demo_orders;
  held public.demo_positions;
  latest numeric;
begin
  for waiting in
    select * from public.demo_orders o where o.competition_entry_id = p_entry and o.status = 'pending'
    order by o.id for update
  loop
    perform private.demo_end_order(waiting, 'cancelled');
  end loop;
  for held in
    select * from public.demo_positions q where q.competition_entry_id = p_entry and q.status = 'open'
    order by q.id for update
  loop
    select m.price into latest from public.demo_markets m where m.symbol = held.symbol;
    perform private.demo_close_part(held, 100,
      case when latest is null then held.entry_price
        else private.demo_side_price(latest, held.spread_percent, held.side = 'sell') end,
      'competition_end', null);
  end loop;
end;
$$;

-- The admins who manage competitions, for their notices.
create function private.competition_admins()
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
  where rp.permission_key = 'competitions.manage'
$$;

-- The next copy of a repeating competition, a month later, as a draft.
create function private.repeat_competition(p_comp public.competitions)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id bigint;
begin
  insert into public.competitions (title_ar, title_en, description_ar, description_en, starts_at, ends_at,
    join_until, start_balance, min_trades, repeats_monthly, created_by, repeated_from)
  values (p_comp.title_ar, p_comp.title_en, p_comp.description_ar, p_comp.description_en,
    p_comp.starts_at + interval '1 month', p_comp.ends_at + interval '1 month',
    p_comp.join_until + interval '1 month', p_comp.start_balance, p_comp.min_trades, true,
    p_comp.created_by, p_comp.id)
  on conflict (repeated_from) do nothing
  returning id into new_id;
  if new_id is null then
    return;
  end if;
  insert into public.competition_places (competition_id, place, amount)
  select new_id, l.place, l.amount from public.competition_places l where l.competition_id = p_comp.id;
  perform private.audit('competition.repeat', 'competition', new_id::text, null,
    private.competition_json(new_id), 'Repeats competition ' || p_comp.id);
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select a, 'admin.competition_repeated',
    pg_catalog.jsonb_build_object('competition_id', new_id, 'title_ar', p_comp.title_ar,
      'title_en', p_comp.title_en, 'starts_at', p_comp.starts_at + interval '1 month'),
    'admin.competition_repeated:' || new_id || ':' || a
  from private.competition_admins() a
  on conflict (dedupe_key) do nothing;
end;
$$;

-- Ends one competition whose window is over: closes every book, fixes the results, tells
-- the participants their place and the admins that a review is waiting.
create function private.end_competition(p_comp public.competitions)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry public.competition_entries;
begin
  for entry in select * from public.competition_entries e where e.competition_id = p_comp.id order by e.id for update loop
    perform private.competition_close_book(entry.id);
  end loop;
  update public.competition_entries e
  set final_balance = e.available + e.in_trades,
      trades = (select count(*)::integer from public.demo_positions q where q.competition_entry_id = e.id)
  where e.competition_id = p_comp.id;
  update public.competitions set status = 'ended', ended_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where id = p_comp.id;
  perform private.audit('competition.end', 'competition', p_comp.id::text,
    pg_catalog.jsonb_build_object('status', 'published'), pg_catalog.jsonb_build_object('status', 'ended'),
    'Its window is over');

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select s.user_id, 'competition.ended',
    pg_catalog.jsonb_build_object('competition_id', p_comp.id, 'title_ar', p_comp.title_ar,
      'title_en', p_comp.title_en, 'place', s.place,
      'return_percent', pg_catalog.round(s.return_percent, 2)::text),
    'competition.ended:' || p_comp.id || ':' || s.user_id
  from private.competition_standings(p_comp.id) s
  on conflict (dedupe_key) do nothing;
  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  select a, 'admin.competition_review',
    pg_catalog.jsonb_build_object('competition_id', p_comp.id, 'title_ar', p_comp.title_ar,
      'title_en', p_comp.title_en),
    'admin.competition_review:' || p_comp.id || ':' || a
  from private.competition_admins() a
  on conflict (dedupe_key) do nothing;

  if p_comp.repeats_monthly then
    perform private.repeat_competition(p_comp);
  end if;
end;
$$;

-- Every minute: end competitions whose window is over, release or expire pending prizes.
create function private.run_competitions()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  comp public.competitions;
  prize public.leaderboard_prizes;
  done integer := 0;
begin
  for comp in
    select * from public.competitions c where c.status = 'published' and c.ends_at <= pg_catalog.now()
    order by c.id for update
  loop
    perform private.end_competition(comp);
    done := done + 1;
  end loop;

  for prize in select * from public.leaderboard_prizes p where p.status = 'pending' order by p.id for update loop
    if private.kyc_approved(prize.user_id) and prize.expires_at > pg_catalog.now() then
      perform private.release_leaderboard_prize(prize);
    elsif prize.expires_at <= pg_catalog.now() then
      perform private.cancel_leaderboard_prize(prize, 'The identity was not approved in time', null);
    end if;
  end loop;
  return done;
end;
$$;

-- The admin's side ----------------------------------------------------------------------------

create function private.competition_action_seen(p_request_id uuid, p_competition_id bigint, p_action text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  seen public.competition_actions;
begin
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into seen from public.competition_actions where request_id = p_request_id;
  if not found then
    return false;
  end if;
  if seen.action <> p_action or (p_competition_id is not null and seen.competition_id <> p_competition_id) then
    raise exception 'This request id was already used for another action'
      using errcode = 'invalid_parameter_value';
  end if;
  return true;
end;
$$;

-- A competition with its prizes, as the audit log and the admin read it. Amounts as text.
create function private.competition_json(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.to_jsonb(c) || pg_catalog.jsonb_build_object(
    'start_balance', c.start_balance::text,
    'places', coalesce((select pg_catalog.jsonb_agg(l.amount::text order by l.place)
      from public.competition_places l where l.competition_id = c.id), '[]'::jsonb))
  from public.competitions c where c.id = p_id
$$;

-- Creates a draft (p_id null) or changes one. Returns its id. The prizes are a list of
-- amounts, the first for the first place.
create function public.admin_save_competition(p_id bigint, p_competition jsonb, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  saved_id bigint;
  comp public.competitions;
  before jsonb;
  places jsonb := p_competition -> 'places';
  amount text;
  n integer := 0;
  new_balance numeric(20, 6);
begin
  perform private.require_permission('competitions.manage');
  if private.competition_action_seen(p_request_id, p_id, 'save') then
    return (select competition_id from public.competition_actions where request_id = p_request_id);
  end if;
  if p_id is not null then
    select * into comp from public.competitions where id = p_id for update;
    if not found then
      raise exception 'No such competition' using errcode = 'no_data_found';
    end if;
    if comp.status <> 'draft' then
      raise exception 'Only a draft can be changed' using errcode = 'PT409';
    end if;
    before := private.competition_json(p_id);
  end if;

  if places is null or pg_catalog.jsonb_typeof(places) <> 'array'
    or pg_catalog.jsonb_array_length(places) not between 1 and 50 then
    raise exception 'A competition has one to fifty prizes' using errcode = 'invalid_parameter_value';
  end if;
  new_balance := private.parse_positive(p_competition ->> 'start_balance', 'The starting balance', 6);

  begin
    if p_id is null then
      insert into public.competitions (title_ar, title_en, description_ar, description_en, starts_at, ends_at,
        join_until, start_balance, min_trades, repeats_monthly, created_by)
      values (pg_catalog.btrim(p_competition ->> 'title_ar'), pg_catalog.btrim(p_competition ->> 'title_en'),
        coalesce(pg_catalog.btrim(p_competition ->> 'description_ar'), ''),
        coalesce(pg_catalog.btrim(p_competition ->> 'description_en'), ''),
        (p_competition ->> 'starts_at')::timestamptz, (p_competition ->> 'ends_at')::timestamptz,
        (p_competition ->> 'join_until')::timestamptz, new_balance,
        (p_competition ->> 'min_trades')::integer,
        coalesce((p_competition ->> 'repeats_monthly')::boolean, false), me)
      returning id into saved_id;
    else
      update public.competitions set
        title_ar = pg_catalog.btrim(p_competition ->> 'title_ar'),
        title_en = pg_catalog.btrim(p_competition ->> 'title_en'),
        description_ar = coalesce(pg_catalog.btrim(p_competition ->> 'description_ar'), ''),
        description_en = coalesce(pg_catalog.btrim(p_competition ->> 'description_en'), ''),
        starts_at = (p_competition ->> 'starts_at')::timestamptz,
        ends_at = (p_competition ->> 'ends_at')::timestamptz,
        join_until = (p_competition ->> 'join_until')::timestamptz,
        start_balance = new_balance,
        min_trades = (p_competition ->> 'min_trades')::integer,
        repeats_monthly = coalesce((p_competition ->> 'repeats_monthly')::boolean, false),
        updated_at = pg_catalog.now()
      where id = p_id;
      saved_id := p_id;
      delete from public.competition_places where competition_id = p_id;
    end if;
    for amount in select pg_catalog.jsonb_array_elements_text(places) loop
      n := n + 1;
      insert into public.competition_places (competition_id, place, amount)
      values (saved_id, n, private.parse_positive(amount, 'A prize', 6));
    end loop;
  exception
    when check_violation or not_null_violation or invalid_datetime_format
      or invalid_text_representation or datetime_field_overflow or numeric_value_out_of_range then
      raise exception 'The competition is not valid: %', sqlerrm using errcode = 'invalid_parameter_value';
  end;

  insert into public.competition_actions (request_id, competition_id, action, created_by)
  values (p_request_id, saved_id, 'save', me);
  perform private.audit(case when p_id is null then 'competition.create' else 'competition.update' end,
    'competition', saved_id::text, before, private.competition_json(saved_id), null);
  return saved_id;
end;
$$;

-- Publishes a draft (fresh two-factor code) or cancels a draft or a running competition
-- (with a reason once published: every book is closed, nothing is paid).
create function public.admin_set_competition_status(p_id bigint, p_action text, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  comp public.competitions;
  next_status text;
  reason text := nullif(pg_catalog.btrim(p_reason), '');
  needs numeric;
  free numeric;
  entry public.competition_entries;
begin
  if p_action is null or p_action not in ('publish', 'cancel') then
    raise exception 'Unknown action' using errcode = 'invalid_parameter_value';
  end if;
  perform private.require_permission('competitions.manage', p_action = 'publish');
  if private.competition_action_seen(p_request_id, p_id, p_action) then
    return;
  end if;
  -- One publish at a time, so two windows cannot overlap.
  lock table public.competitions in share row exclusive mode;
  select * into comp from public.competitions where id = p_id for update;
  if not found then
    raise exception 'No such competition' using errcode = 'no_data_found';
  end if;
  next_status := case
    when p_action = 'publish' and comp.status = 'draft' then 'published'
    when p_action = 'cancel' and comp.status in ('draft', 'published') then 'cancelled'
  end;
  if next_status is null then
    raise exception 'The competition is %', comp.status using errcode = 'PT409';
  end if;

  if p_action = 'publish' then
    perform private.require_feature('demo_trading');
    perform private.require_feature('marketing_rewards');
    if comp.ends_at <= pg_catalog.now() then
      raise exception 'The competition has already ended' using errcode = 'invalid_parameter_value';
    end if;
    if exists (select 1 from public.competitions c where c.id <> comp.id and c.status = 'published'
               and c.starts_at < comp.ends_at and comp.starts_at < c.ends_at) then
      raise exception 'Another competition runs at that time' using errcode = 'PT409', hint = 'overlap';
    end if;
    perform private.sync_marketing_budget();
    needs := coalesce((select pg_catalog.sum(l.amount) from public.competition_places l where l.competition_id = comp.id), 0);
    free := coalesce(private.marketing_monthly(), 0) - private.marketing_spent_this_month() - private.marketing_reserved();
    if needs > free then
      raise exception 'This competition may pay % USDT; % USDT is left in this month''s budget', needs,
        greatest(free, 0)
        using errcode = 'invalid_parameter_value', hint = 'over_budget';
    end if;
  end if;
  if p_action = 'cancel' and comp.status = 'published' then
    if coalesce(pg_catalog.char_length(reason), 0) < 3 then
      raise exception 'Say why the competition is cancelled' using errcode = 'invalid_parameter_value';
    end if;
    for entry in select * from public.competition_entries e where e.competition_id = comp.id order by e.id for update loop
      perform private.competition_close_book(entry.id);
    end loop;
  end if;

  update public.competitions set status = next_status, updated_at = pg_catalog.now(),
    published_at = case when p_action = 'publish' then pg_catalog.now() else published_at end
  where id = p_id;
  insert into public.competition_actions (request_id, competition_id, action, created_by)
  values (p_request_id, p_id, p_action, auth.uid());
  perform private.audit('competition.' || p_action, 'competition', p_id::text,
    pg_catalog.jsonb_build_object('status', comp.status),
    pg_catalog.jsonb_build_object('status', next_status), reason);
end;
$$;

-- Every competition, or one, newest first, with its prizes and how many joined.
create function public.admin_list_competitions(p_id bigint default null)
returns table (
  id bigint,
  title_ar text,
  title_en text,
  description_ar text,
  description_en text,
  starts_at timestamptz,
  ends_at timestamptz,
  join_until timestamptz,
  start_balance text,
  min_trades integer,
  repeats_monthly boolean,
  status text,
  places text[],
  prize_total text,
  entries integer,
  repeated_from bigint,
  ended_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('competitions.manage');
  return query
  select c.id, c.title_ar, c.title_en, c.description_ar, c.description_en, c.starts_at, c.ends_at,
    c.join_until, c.start_balance::text, c.min_trades, c.repeats_monthly, c.status,
    coalesce((select pg_catalog.array_agg(l.amount::text order by l.place)
      from public.competition_places l where l.competition_id = c.id), '{}'::text[]),
    coalesce((select pg_catalog.sum(l.amount) from public.competition_places l where l.competition_id = c.id), 0)::numeric(20, 6)::text,
    (select pg_catalog.count(*)::integer from public.competition_entries e where e.competition_id = c.id),
    c.repeated_from, c.ended_at, c.paid_at, c.created_at
  from public.competitions c
  where p_id is null or c.id = p_id
  order by c.starts_at desc, c.id desc
  limit 200;
end;
$$;

-- The full standings for the review: every entry, with whether it shares a device with
-- another account, whether its identity is approved, and the prize its place would get.
create function public.admin_competition_standings(p_id bigint)
returns table (
  entry_id bigint,
  username text,
  place integer,
  prize text,
  return_percent text,
  final_balance text,
  trades integer,
  qualified boolean,
  excluded boolean,
  exclude_reason text,
  shared_device boolean,
  identity_approved boolean,
  paid_prize text,
  paid_status text,
  paid_prize_id bigint,
  paid_expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('competitions.manage');
  return query
  select s.entry_id, pr.username, s.place,
    (select l.amount::text from public.competition_places l where l.competition_id = p_id and l.place = s.place),
    pg_catalog.round(s.return_percent, 2)::text, s.value::numeric(20, 6)::text, s.trades, s.qualified, s.excluded,
    e.exclude_reason,
    exists (select 1 from public.device_sightings a join public.device_sightings b on b.device_id = a.device_id
            where a.user_id = s.user_id and b.user_id <> s.user_id),
    private.kyc_approved(s.user_id),
    p.amount::text, p.status, p.id, p.expires_at
  from private.competition_standings(p_id) s
  join public.competition_entries e on e.id = s.entry_id
  join public.profiles pr on pr.id = s.user_id
  left join public.leaderboard_prizes p on p.board = 'competition' and p.board_id = p_id and p.user_id = s.user_id
  order by s.excluded, s.place nulls last, s.return_percent desc, s.trades desc, s.joined_at, s.entry_id
  limit 1000;
end;
$$;

-- Excludes an entry from the places (with a reason) or brings it back, while the review
-- waits. The next entries move up.
create function public.admin_set_competition_entry(p_entry bigint, p_excluded boolean, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry public.competition_entries;
  comp public.competitions;
  reason text := nullif(pg_catalog.btrim(p_reason), '');
  action text := case when p_excluded then 'exclude' else 'include' end;
begin
  perform private.require_permission('competitions.manage');
  if p_excluded is null then
    raise exception 'Say whether the entry is excluded' using errcode = 'invalid_parameter_value';
  end if;
  select * into entry from public.competition_entries where id = p_entry for update;
  if not found then
    raise exception 'No such entry' using errcode = 'no_data_found';
  end if;
  if private.competition_action_seen(p_request_id, entry.competition_id, action) then
    return;
  end if;
  select * into comp from public.competitions where id = entry.competition_id for update;
  if comp.status <> 'ended' then
    raise exception 'Entries are reviewed after the end and before the payment' using errcode = 'PT409';
  end if;
  if p_excluded and coalesce(pg_catalog.char_length(reason), 0) < 3 then
    raise exception 'Say why the entry is excluded' using errcode = 'invalid_parameter_value';
  end if;
  update public.competition_entries
  set excluded_at = case when p_excluded then pg_catalog.now() end,
      exclude_reason = case when p_excluded then reason end
  where id = p_entry;
  insert into public.competition_actions (request_id, competition_id, action, created_by)
  values (p_request_id, entry.competition_id, action, auth.uid());
  perform private.audit('competition.' || action, 'competition_entry', p_entry::text,
    pg_catalog.jsonb_build_object('excluded', entry.excluded_at is not null),
    pg_catalog.jsonb_build_object('excluded', p_excluded), reason);
end;
$$;

-- Pays the places (fresh two-factor code): each prize from the marketing budget to the
-- entry at that place, available or pending_rewards. All or nothing.
create function public.admin_pay_competition(p_id bigint, p_request_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  comp public.competitions;
  winner record;
  verified boolean;
  tx bigint;
  prize_id bigint;
  window_length interval;
  paid integer := 0;
begin
  perform private.require_permission('competitions.manage', true);
  if private.competition_action_seen(p_request_id, p_id, 'pay') then
    return (select pg_catalog.count(*)::integer from public.leaderboard_prizes p
            where p.board = 'competition' and p.board_id = p_id);
  end if;
  perform private.require_feature('marketing_rewards');
  select * into comp from public.competitions where id = p_id for update;
  if not found then
    raise exception 'No such competition' using errcode = 'no_data_found';
  end if;
  if comp.status <> 'ended' then
    raise exception 'The competition is %', comp.status using errcode = 'PT409';
  end if;
  window_length := private.setting_duration('challenges.unverified_reward_window');
  perform private.sync_marketing_budget();

  for winner in
    select s.user_id, s.place, l.amount
    from private.competition_standings(p_id) s
    join public.competition_places l on l.competition_id = p_id and l.place = s.place
    order by s.place
  loop
    verified := private.kyc_approved(winner.user_id);
    begin
      tx := private.post_transaction('competition_prize', 'competition-prize:' || p_id || ':' || winner.place,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('account', private.ledger_account('marketing_budget'),
            'amount', winner.amount::text),
          pg_catalog.jsonb_build_object('account',
            private.ledger_account(case when verified then 'available' else 'pending_rewards' end, winner.user_id),
            'amount', (-winner.amount)::text)),
        null, 'competition', p_id::text);
    exception when check_violation then
      raise exception 'The marketing budget cannot pay these prizes now' using errcode = 'PT409',
        hint = 'over_budget';
    end;
    insert into public.leaderboard_prizes (board, board_id, place, user_id, amount, status, transaction_id, expires_at)
    values ('competition', p_id, winner.place, winner.user_id, winner.amount,
      case when verified then 'paid' else 'pending' end, tx,
      case when not verified then pg_catalog.now() + window_length end)
    returning id into prize_id;
    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (winner.user_id, case when verified then 'competition.won' else 'competition.prize_pending' end,
      pg_catalog.jsonb_build_object('competition_id', p_id, 'place', winner.place, 'amount', winner.amount::text,
        'title_ar', comp.title_ar, 'title_en', comp.title_en,
        'expires_at', case when not verified then pg_catalog.now() + window_length end),
      'competition.prize:' || prize_id)
    on conflict (dedupe_key) do nothing;
    paid := paid + 1;
  end loop;

  update public.competitions set status = 'paid', paid_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where id = p_id;
  insert into public.competition_actions (request_id, competition_id, action, created_by)
  values (p_request_id, p_id, 'pay', auth.uid());
  perform private.audit('competition.pay', 'competition', p_id::text,
    pg_catalog.jsonb_build_object('status', 'ended'),
    pg_catalog.jsonb_build_object('status', 'paid', 'prizes', paid), null);
  -- What no place took goes back to capital with the month's sync.
  perform private.sync_marketing_budget();
  return paid;
end;
$$;

-- Cancels a pending prize (fresh two-factor code, with a reason).
create function public.admin_cancel_leaderboard_prize(p_prize_id bigint, p_reason text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  prize public.leaderboard_prizes;
  reason text := pg_catalog.btrim(p_reason);
begin
  perform private.require_permission('competitions.manage', true);
  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into prize from public.leaderboard_prizes where id = p_prize_id for update;
  if not found then
    raise exception 'No such prize' using errcode = 'no_data_found';
  end if;
  if prize.cancel_request_id = p_request_id then
    return;
  end if;
  if prize.status <> 'pending' then
    raise exception 'Only a pending prize can be cancelled' using errcode = 'PT409';
  end if;
  if coalesce(pg_catalog.char_length(reason), 0) < 3 then
    raise exception 'Say why the prize is cancelled' using errcode = 'invalid_parameter_value';
  end if;
  perform private.cancel_leaderboard_prize(prize, reason, p_request_id);
  perform private.audit('competition.prize_cancel', 'leaderboard_prize', prize.id::text,
    pg_catalog.jsonb_build_object('status', 'pending'), pg_catalog.jsonb_build_object('status', 'cancelled'), reason);
  perform private.sync_marketing_budget();
end;
$$;

-- The user's side -----------------------------------------------------------------------------

-- The competitions a person sees: published ones still running or about to start, and the
-- latest ended one. With the caller's entry, place and prize.
create function public.get_competitions()
returns table (
  id bigint,
  title_ar text,
  title_en text,
  description_ar text,
  description_en text,
  starts_at timestamptz,
  ends_at timestamptz,
  join_until timestamptz,
  start_balance text,
  min_trades integer,
  status text,
  places text[],
  entries integer,
  joined boolean,
  my_value text,
  my_return_percent text,
  my_trades integer,
  my_place integer,
  my_prize text,
  my_prize_status text,
  phase text,
  can_join boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  return query
  with shown as (
    select c.* from public.competitions c where c.status = 'published'
    union all
    (select c.* from public.competitions c where c.status in ('ended', 'paid')
     order by c.ends_at desc, c.id desc limit 1)
  )
  select c.id, c.title_ar, c.title_en, c.description_ar, c.description_en, c.starts_at, c.ends_at,
    c.join_until, c.start_balance::text, c.min_trades,
    -- A review in progress is shown as ended.
    case when c.status = 'paid' then 'ended' else c.status end,
    coalesce((select pg_catalog.array_agg(l.amount::text order by l.place)
      from public.competition_places l where l.competition_id = c.id), '{}'::text[]),
    (select pg_catalog.count(*)::integer from public.competition_entries e
     where e.competition_id = c.id and e.excluded_at is null),
    s.entry_id is not null,
    s.value::numeric(20, 6)::text,
    pg_catalog.round(s.return_percent, 2)::text,
    s.trades,
    -- Places are final only once paid.
    case when c.status in ('published', 'paid') then s.place end,
    p.amount::text, p.status,
    -- Where the competition stands, so the screens never compare clocks themselves.
    case
      when c.status = 'paid' then 'final'
      when c.status = 'ended' or pg_catalog.now() >= c.ends_at then 'review'
      when pg_catalog.now() < c.starts_at then 'upcoming'
      else 'running'
    end,
    c.status = 'published' and pg_catalog.now() < c.join_until
  from shown c
  left join lateral (select * from private.competition_standings(c.id) x where x.user_id = me) s on true
  left join public.leaderboard_prizes p on p.board = 'competition' and p.board_id = c.id and p.user_id = me
  order by c.starts_at, c.id;
end;
$$;

-- Joins a published competition before its last joining moment: opens the competition
-- account with the starting balance. Joining twice returns the same entry.
create function public.join_competition(p_competition bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
  comp public.competitions;
  entry_id bigint;
begin
  perform private.require_feature('demo_trading');
  perform private.demo_account(me);
  select * into comp from public.competitions c where c.id = p_competition for share;
  if not found or comp.status <> 'published' then
    raise exception 'This competition is not open' using errcode = 'PT409', hint = 'competition_closed';
  end if;
  select e.id into entry_id from public.competition_entries e where e.competition_id = comp.id and e.user_id = me;
  if found then
    return entry_id;
  end if;
  if pg_catalog.now() > comp.join_until then
    raise exception 'Joining this competition has closed' using errcode = 'PT409', hint = 'join_closed';
  end if;
  insert into public.competition_entries (competition_id, user_id, available, in_trades)
  values (comp.id, me, 0, 0)
  on conflict (competition_id, user_id) do nothing
  returning id into entry_id;
  if entry_id is null then
    return (select e.id from public.competition_entries e where e.competition_id = comp.id and e.user_id = me);
  end if;
  insert into public.demo_transactions (user_id, kind, available_change, in_trades_change, house_change,
    competition_entry_id, dedupe_key)
  values (me, 'competition_start', comp.start_balance, 0, -comp.start_balance, entry_id,
    'competition-start:' || entry_id);
  perform private.demo_book_move(me, entry_id, comp.start_balance, 0);
  return entry_id;
end;
$$;

-- The caller's competition account: balances, value now, return, trades and place.
create function public.get_my_competition_account(p_competition bigint)
returns table (
  available text,
  in_trades text,
  value text,
  start_balance text,
  return_percent text,
  trades integer,
  min_trades integer,
  place integer,
  trading boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  return query
  select e.available::text, e.in_trades::text, s.value::numeric(20, 6)::text, c.start_balance::text,
    pg_catalog.round(s.return_percent, 2)::text, s.trades, c.min_trades, s.place,
    c.status = 'published' and pg_catalog.now() >= c.starts_at and pg_catalog.now() < c.ends_at
  from public.competition_entries e
  join public.competitions c on c.id = e.competition_id
  join private.competition_standings(p_competition) s on s.entry_id = e.id
  where e.competition_id = p_competition and e.user_id = me;
end;
$$;

-- The board: the first places, then the caller's own row if it is further down. People
-- appear by username and picture, with level and rank. Excluded entries are not shown.
create function public.get_competition_board(p_competition bigint, p_limit integer default 50)
returns table (
  place integer,
  username text,
  avatar_path text,
  level text,
  team_rank text,
  return_percent text,
  trades integer,
  qualified boolean,
  prize text,
  is_me boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_user();
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Ask for 1 to 100 places' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (select 1 from public.competitions c where c.id = p_competition and c.status in ('published', 'ended', 'paid')) then
    raise exception 'No such competition' using errcode = 'no_data_found';
  end if;
  return query
  with s as (
    select x.*, pg_catalog.row_number() over (
      order by x.place is null, x.place, x.return_percent desc, x.trades desc, x.joined_at, x.entry_id) as n
    from private.competition_standings(p_competition) x where not x.excluded
  )
  select s.place, pr.username, pr.avatar_path, private.user_level(s.user_id), 'member'::text,
    pg_catalog.round(s.return_percent, 2)::text, s.trades, s.qualified,
    (select l.amount::text from public.competition_places l where l.competition_id = p_competition and l.place = s.place),
    s.user_id = me
  from s
  join public.profiles pr on pr.id = s.user_id
  where s.n <= p_limit or s.user_id = me
  order by s.n;
end;
$$;

-- Grants --------------------------------------------------------------------------------------

revoke all on function private.guard_competition() from public, anon, authenticated, service_role;
revoke all on function private.guard_competition_places() from public, anon, authenticated, service_role;
revoke all on function private.guard_competition_entry() from public, anon, authenticated, service_role;
revoke all on function private.demo_book_move(uuid, bigint, numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function private.demo_book_ends(bigint) from public, anon, authenticated, service_role;
revoke all on function private.demo_slots_used(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.competition_trading_entry(uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function private.demo_book_live(bigint) from public, anon, authenticated, service_role;
revoke all on function private.competition_entry_value(public.competition_entries) from public, anon, authenticated, service_role;
revoke all on function private.competition_standings(bigint) from public, anon, authenticated, service_role;
revoke all on function private.guard_leaderboard_prizes() from public, anon, authenticated, service_role;
revoke all on function private.competition_left_to_pay(bigint) from public, anon, authenticated, service_role;
revoke all on function private.release_leaderboard_prize(public.leaderboard_prizes) from public, anon, authenticated, service_role;
revoke all on function private.cancel_leaderboard_prize(public.leaderboard_prizes, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.release_leaderboard_prizes_on_approval() from public, anon, authenticated, service_role;
revoke all on function private.competition_close_book(bigint) from public, anon, authenticated, service_role;
revoke all on function private.competition_admins() from public, anon, authenticated, service_role;
revoke all on function private.repeat_competition(public.competitions) from public, anon, authenticated, service_role;
revoke all on function private.end_competition(public.competitions) from public, anon, authenticated, service_role;
revoke all on function private.run_competitions() from public, anon, authenticated, service_role;
revoke all on function private.competition_action_seen(uuid, bigint, text) from public, anon, authenticated, service_role;
revoke all on function private.competition_json(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_save_competition(bigint, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_competition_status(bigint, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_competitions(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_competition_standings(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_competition_entry(bigint, boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_pay_competition(bigint, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_cancel_leaderboard_prize(bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_competitions() from public, anon, authenticated, service_role;
revoke all on function public.join_competition(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_my_competition_account(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_competition_board(bigint, integer) from public, anon, authenticated, service_role;
revoke all on function public.demo_open_position(uuid, text, text, text, integer, text, text, text, uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function public.demo_place_order(uuid, text, text, text, text, text, integer, text, text, text, uuid, bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_my_demo_positions(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_my_demo_orders(bigint) from public, anon, authenticated, service_role;
grant execute on function public.admin_save_competition(bigint, jsonb, uuid) to authenticated;
grant execute on function public.admin_set_competition_status(bigint, text, text, uuid) to authenticated;
grant execute on function public.admin_list_competitions(bigint) to authenticated;
grant execute on function public.admin_competition_standings(bigint) to authenticated;
grant execute on function public.admin_set_competition_entry(bigint, boolean, text, uuid) to authenticated;
grant execute on function public.admin_pay_competition(bigint, uuid) to authenticated;
grant execute on function public.admin_cancel_leaderboard_prize(bigint, text, uuid) to authenticated;
grant execute on function public.get_competitions() to authenticated;
grant execute on function public.join_competition(bigint) to authenticated;
grant execute on function public.get_my_competition_account(bigint) to authenticated;
grant execute on function public.get_competition_board(bigint, integer) to authenticated;
grant execute on function public.get_my_demo_positions(bigint) to authenticated;
grant execute on function public.get_my_demo_orders(bigint) to authenticated;
grant execute on function public.demo_open_position(uuid, text, text, text, integer, text, text, text, uuid, bigint) to service_role;
grant execute on function public.demo_place_order(uuid, text, text, text, text, text, integer, text, text, text, uuid, bigint) to service_role;

-- Every minute, where the scheduler exists (every Supabase project).
do $$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    perform cron.schedule('competitions', '* * * * *', 'select private.run_competitions()');
  end if;
end;
$$;
