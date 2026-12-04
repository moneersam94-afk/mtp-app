-- Task 1.7: closing a managed trade and distributing its real result. Decisions approved by
-- the owner on 2026-12-04:
-- 1. The admin enters the result as a percent only, with up to four decimals, never below
--    -100. It applies to each participant's amount.
-- 2. Every amount is cut toward zero at six decimals: a profit, a loss, a fee, a referral
--    share. A loss or a fee is never rounded up against the participant. Each line is the
--    participant's own amount times the percent, so the trading account pays or receives
--    exactly the sum of the lines: nothing is left over.
-- 3. A proof (a picture or a PDF from the trading platform, at most 10 MB) is optional when
--    closing and can be attached later. Trades closed without one are listed for the admin
--    and will be marked on the public results page (task 1.11).
-- 4. A loss above the declared max-loss is accepted with a reason stored with the trade.
-- 5. A correction recomputes every line with the right percent and books the difference as
--    new transactions, with a reason and a fresh two-factor code. The original entries never
--    change. When a correction takes more than a user's available balance, it takes what is
--    there and the rest is the platform's recorded loss (correction_losses).
-- 6. Referral shares are paid from the fee only while referral.enabled is on (phase 2), into
--    the referrer's available balance. Until phase 2 everyone is a Member.
-- 7. A trade with no participants closes with its result and moves no money.
-- The performance fee is the one fixed on each participation when it was made (task 1.6).
-- No fee on a loss or on a zero result.

-- What a correction cannot take from a user is the platform's loss, kept apart so the
-- admin sees it.
alter table public.ledger_accounts drop constraint ledger_accounts_chart;
alter table public.ledger_accounts add constraint ledger_accounts_chart check (
  case
    when code in ('available', 'in_trades', 'pending_withdrawal', 'pending_rewards')
      then owner_id is not null and kind = 'liability' and non_negative
    when code = 'platform_revenue' then owner_id is null and kind = 'revenue' and not non_negative
    when code = 'marketing_budget' then owner_id is null and kind = 'equity' and non_negative
    when code = 'owner_capital' then owner_id is null and kind = 'equity' and not non_negative
    when code = 'rounding' then owner_id is null and kind = 'equity' and not non_negative
    when code = 'gateway_fees' then owner_id is null and kind = 'expense' and not non_negative
    when code = 'correction_losses' then owner_id is null and kind = 'expense' and not non_negative
    when code = 'pending_deposits' then owner_id is null and kind = 'liability' and non_negative
    when code in ('trading_account', 'payout_wallet') or code ~ '^custody:[a-z][a-z0-9_]*$'
      then owner_id is null and kind = 'asset' and not non_negative
    else false
  end
);

insert into public.ledger_accounts (code, kind, non_negative) values
  ('correction_losses', 'expense', false);

-- One kind of movement per line of a closing, so the wallet history and totals read each
-- one plainly. A correction keeps its own types, shown to the user as a correction.
insert into public.ledger_transaction_types (key, description, category) values
  ('trade_return', 'A closed trade returns the amount that was put in.', 'trade'),
  ('trade_profit', 'The participant''s share of a trade''s profit, before the fee.', 'trade_result'),
  ('trade_loss', 'The participant''s share of a trade''s loss.', 'trade_result'),
  ('performance_fee', 'The performance fee on a profitable trade, to platform revenue.', 'performance_fee'),
  ('referral_share_first', 'A first-generation referrer''s share of the platform''s fee.', 'referral_reward_gen1'),
  ('referral_share_second', 'A second-generation referrer''s share of the platform''s fee.', 'referral_reward_gen2'),
  ('trade_result_correction', 'A corrected trade result: the difference in profit or loss.', 'correction'),
  ('performance_fee_correction', 'A corrected trade result: the difference in the performance fee.', 'correction'),
  ('referral_first_correction', 'A corrected trade result: the difference in a first-generation share.', 'correction'),
  ('referral_second_correction', 'A corrected trade result: the difference in a second-generation share.', 'correction');

-- Trades -------------------------------------------------------------------------------

alter table public.trades
  -- The result first entered. A correction never changes it; see trade_corrections.
  add column result_percent numeric(9, 4) check (result_percent >= -100),
  add column closed_at timestamptz,
  -- Why a loss went past the declared max-loss.
  add column over_limit_reason text check (char_length(over_limit_reason) <= 500),
  add column result_note_ar text check (char_length(result_note_ar) <= 500),
  add column result_note_en text check (char_length(result_note_en) <= 500),
  add constraint trades_closed check (
    (status = 'closed') = (closed_at is not null)
    and (status = 'closed') = (result_percent is not null)
    and (over_limit_reason is null or status = 'closed')
    and ((result_note_ar is null and result_note_en is null) or status = 'closed')
  );

-- A participation ends refunded (a cancelled trade) or closed (a closed trade).
alter table public.trade_participations drop constraint trade_participations_status_check;
alter table public.trade_participations add constraint trade_participations_status_check
  check (status in ('active', 'refunded', 'closed'));

alter table public.trade_actions drop constraint trade_actions_action_check;
alter table public.trade_actions add constraint trade_actions_action_check
  check (action in ('create', 'update_limits', 'close_entry', 'execute', 'cancel', 'close', 'correct', 'attach_proof'));

-- The 1.5 guard, with one more way for a participation to end: closed with its trade.
create or replace function private.guard_trade_records()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Trade records are never deleted' using errcode = 'restrict_violation';
  end if;

  if tg_table_name = 'trades' then
    if old.status in ('closed', 'cancelled') then
      raise exception 'A finished trade never changes' using errcode = 'restrict_violation';
    end if;
    if (new.id, new.instrument, new.code, new.entry_opens_at, new.min_per_user, new.max_per_user,
        new.allow_auto, new.quota_exempt, new.note_ar, new.note_en, new.created_by, new.created_at)
      is distinct from
       (old.id, old.instrument, old.code, old.entry_opens_at, old.min_per_user, old.max_per_user,
        old.allow_auto, old.quota_exempt, old.note_ar, old.note_en, old.created_by, old.created_at)
    then
      raise exception 'These terms of a trade never change' using errcode = 'restrict_violation';
    end if;
    if new.entry_closes_at > old.entry_closes_at then
      raise exception 'Entry to a trade is never reopened or extended' using errcode = 'restrict_violation';
    end if;
    if not (
      new.status = old.status
      or (old.status = 'open' and new.status in ('executed', 'cancelled'))
      or (old.status = 'executed' and new.status = 'closed')
    ) then
      raise exception 'A trade cannot go from % to %', old.status, new.status
        using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  if tg_table_name = 'trade_participations' then
    if (new.id, new.trade_id, new.user_id, new.amount, new.join_transaction_id, new.joined_at)
        is distinct from (old.id, old.trade_id, old.user_id, old.amount, old.join_transaction_id, old.joined_at)
      or not (old.status = 'active' and new.status in ('refunded', 'closed'))
    then
      raise exception 'A participation changes only when it is refunded or closed' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  if tg_table_name = 'trade_actions' then
    raise exception 'Trade actions are never changed' using errcode = 'restrict_violation';
  end if;

  -- notification_outbox: only the delivery time is ever set, once.
  if (new.id, new.user_id, new.event, new.payload, new.dedupe_key, new.created_at)
      is distinct from (old.id, old.user_id, old.event, old.payload, old.dedupe_key, old.created_at)
    or old.delivered_at is not null
  then
    raise exception 'A notification only gets its delivery time' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

-- A closed trade still used its slot in the weekly quota; only a refund gives it back.
create or replace function private.quota_used(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.trade_participations p
  where p.user_id = p_user and p.quota_week = private.quota_week()
    and p.counts_in_quota and p.status in ('active', 'closed');
$$;

-- What each participant got, line by line. Version 0 is the closing; each correction adds
-- the next version for every participant. Nothing here is ever changed or removed.
create table public.trade_settlement_lines (
  id bigint generated always as identity primary key,
  trade_id bigint not null references public.trades (id),
  participation_id bigint not null references public.trade_participations (id),
  user_id uuid not null references auth.users (id),
  version integer not null check (version >= 0),
  result_percent numeric(9, 4) not null check (result_percent >= -100),
  amount numeric(20, 6) not null check (amount > 0),
  fee_percent numeric(5, 2) not null,
  profit numeric(20, 6) not null check (profit >= 0),
  loss numeric(20, 6) not null check (loss >= 0 and loss <= amount),
  fee numeric(20, 6) not null check (fee >= 0 and fee <= profit),
  -- Referral shares, fixed at the closing: who and at what percent of the fee.
  first_user uuid references auth.users (id),
  first_percent numeric(5, 2) not null,
  first_amount numeric(20, 6) not null check (first_amount >= 0),
  second_user uuid references auth.users (id),
  second_percent numeric(5, 2) not null,
  second_amount numeric(20, 6) not null check (second_amount >= 0),
  -- What a correction could not take, booked as the platform's loss.
  user_shortfall numeric(20, 6) not null default 0 check (user_shortfall >= 0),
  first_shortfall numeric(20, 6) not null default 0 check (first_shortfall >= 0),
  second_shortfall numeric(20, 6) not null default 0 check (second_shortfall >= 0),
  created_at timestamptz not null default pg_catalog.now(),
  unique (participation_id, version),
  check (profit = 0 or loss = 0),
  check (first_amount + second_amount <= fee),
  check (first_user is not null or (first_percent = 0 and first_amount = 0)),
  check (second_user is not null or (second_percent = 0 and second_amount = 0))
);
alter table public.trade_settlement_lines enable row level security;
create index trade_settlement_lines_trade on public.trade_settlement_lines (trade_id, version);

-- Each correction of a closed trade's result, in order.
create table public.trade_corrections (
  id bigint generated always as identity primary key,
  trade_id bigint not null references public.trades (id),
  version integer not null check (version >= 1),
  result_percent numeric(9, 4) not null check (result_percent >= -100),
  reason text not null check (char_length(btrim(reason)) >= 3),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default pg_catalog.now(),
  unique (trade_id, version)
);
alter table public.trade_corrections enable row level security;

-- Proofs of a trade's result: files in the private trade-proofs bucket.
create table public.trade_proofs (
  id bigint generated always as identity primary key,
  trade_id bigint not null references public.trades (id),
  object_path text not null unique,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default pg_catalog.now()
);
alter table public.trade_proofs enable row level security;
create index trade_proofs_trade on public.trade_proofs (trade_id);

create function private.guard_trade_history()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Trade results are never changed or removed: a correction adds to them'
    using errcode = 'restrict_violation';
end;
$$;

create trigger guard before update or delete on public.trade_settlement_lines
  for each row execute function private.guard_trade_history();
create trigger guard_truncate before truncate on public.trade_settlement_lines
  for each statement execute function private.guard_trade_history();
create trigger guard before update or delete on public.trade_corrections
  for each row execute function private.guard_trade_history();
create trigger guard_truncate before truncate on public.trade_corrections
  for each statement execute function private.guard_trade_history();
create trigger guard before update or delete on public.trade_proofs
  for each row execute function private.guard_trade_history();
create trigger guard_truncate before truncate on public.trade_proofs
  for each statement execute function private.guard_trade_history();

-- Proof files ---------------------------------------------------------------------------

-- Whether the caller holds a permission. Storage policies use it; it tells nothing about
-- anyone else.
create function public.i_have_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_permission(p_permission);
$$;

-- Private: only admins who manage trades upload and read. A file is never replaced or
-- deleted (no policy allows it). The public results page (task 1.11) will decide what to
-- show.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trade-proofs', 'trade-proofs', false, 10485760,
  array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);

create policy trade_proofs_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'trade-proofs' and (select public.i_have_permission('trades.manage')));
create policy trade_proofs_read on storage.objects for select to authenticated
  using (bucket_id = 'trade-proofs' and (select public.i_have_permission('trades.manage')));

-- Helpers -------------------------------------------------------------------------------

-- A result percent as the admin types it: up to four decimals, at least -100.
create function private.parse_result_percent(value text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  percent numeric;
begin
  if value is null or pg_catalog.btrim(value) !~ '^-?(0|[1-9][0-9]{0,4})(\.[0-9]{1,4})?$' then
    raise exception 'The result is a percent with at most four decimals, like 2.5 or -1.25'
      using errcode = 'invalid_parameter_value';
  end if;
  percent := pg_catalog.btrim(value)::numeric;
  if percent < -100 then
    raise exception 'A loss never passes the amount put in: the result is at least -100%%'
      using errcode = 'invalid_parameter_value';
  end if;
  return percent::numeric(9, 4);
end;
$$;

-- One participant's line for a result. Every amount is cut toward zero at six decimals.
create function private.settle_amounts(
  p_amount numeric,
  p_fee_percent numeric,
  p_result_percent numeric,
  p_first_percent numeric,
  p_second_percent numeric
)
returns table (profit numeric, loss numeric, fee numeric, first_amount numeric, second_amount numeric)
language sql
immutable
set search_path = ''
as $$
  with base as (
    select
      case when p_result_percent > 0
        then pg_catalog.trunc(p_amount * p_result_percent / 100, 6) else 0 end as profit,
      case when p_result_percent < 0
        then least(p_amount, pg_catalog.trunc(p_amount * -p_result_percent / 100, 6)) else 0 end as loss
  ), fees as (
    select b.profit, b.loss, pg_catalog.trunc(b.profit * p_fee_percent / 100, 6) as fee
    from base b
  )
  select f.profit, f.loss, f.fee,
    pg_catalog.trunc(f.fee * p_first_percent / 100, 6),
    pg_catalog.trunc(f.fee * p_second_percent / 100, 6)
  from fees f;
$$;

-- The latest version of a trade's result: 0 when it was never corrected.
create function private.trade_version(p_trade_id bigint)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(max(c.version), 0) from public.trade_corrections c where c.trade_id = p_trade_id;
$$;

-- The result in force: the latest correction, or the one entered at closing.
create function private.trade_result_percent(p_trade public.trades)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select c.result_percent from public.trade_corrections c
     where c.trade_id = p_trade.id order by c.version desc limit 1),
    p_trade.result_percent);
$$;

-- Every participant's line for a result. A trade being closed takes the referrers and their
-- percents from now; a closed trade keeps the ones fixed when it closed.
create function private.compute_lines(p_trade public.trades, p_result_percent numeric)
returns table (
  participation_id bigint,
  user_id uuid,
  amount numeric,
  fee_percent numeric,
  profit numeric,
  loss numeric,
  fee numeric,
  first_user uuid,
  first_percent numeric,
  first_amount numeric,
  second_user uuid,
  second_percent numeric,
  second_amount numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  referral_on boolean;
  first_share numeric;
  second_share numeric;
begin
  if p_trade.status = 'closed' then
    return query
      select l.participation_id, l.user_id, l.amount, l.fee_percent, s.profit, s.loss, s.fee,
        l.first_user, l.first_percent, s.first_amount, l.second_user, l.second_percent, s.second_amount
      from public.trade_settlement_lines l
      cross join lateral private.settle_amounts(
        l.amount, l.fee_percent, p_result_percent, l.first_percent, l.second_percent) s
      where l.trade_id = p_trade.id and l.version = 0
      order by l.participation_id;
    return;
  end if;

  -- Read first: a setting call inside the query would also be run by the planner.
  referral_on := private.setting_boolean('referral.enabled');
  -- Until phase 2 computes team ranks, every referrer is a Member.
  first_share := case when referral_on then private.setting_numeric('ranks.member.gen1_share') else 0 end;
  second_share := case when referral_on then private.setting_numeric('ranks.member.gen2_share') else 0 end;

  return query
    select p.id, p.user_id, p.amount, p.fee_percent, s.profit, s.loss, s.fee,
      r.first_user, r.first_percent, s.first_amount, r.second_user, r.second_percent, s.second_amount
    from public.trade_participations p
    left join public.profiles me on me.id = p.user_id
    left join public.profiles up on up.id = me.referrer_id
    cross join lateral (
      select
        case when referral_on then me.referrer_id end as first_user,
        case when referral_on and me.referrer_id is not null then first_share else 0 end as first_percent,
        case when referral_on then up.referrer_id end as second_user,
        case when referral_on and up.referrer_id is not null then second_share else 0 end as second_percent
    ) r
    cross join lateral private.settle_amounts(
      p.amount, p.fee_percent, p_result_percent, r.first_percent, r.second_percent) s
    where p.trade_id = p_trade.id and p.status = 'active'
    order by p.id;
end;
$$;

-- One ledger entry, or none when the amount is zero (the ledger refuses zero entries).
create function private.entry(p_account bigint, p_amount numeric)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p_amount = 0 then '[]'::jsonb
    else pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'account', p_account, 'amount', p_amount::numeric(20, 6)::text)) end;
$$;

-- Posts a transaction when it moves anything.
create function private.post_trade_movement(
  p_type text, p_key text, p_entries jsonb, p_reason text, p_trade_id bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_catalog.jsonb_array_length(p_entries) < 2 then
    return null;
  end if;
  return private.post_transaction(p_type, p_key, p_entries, p_reason, 'trade', p_trade_id::text);
end;
$$;

-- A user's available balance now.
create function private.available_balance(p_user uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select a.balance from public.ledger_accounts a where a.id = private.ledger_account('available', p_user);
$$;

-- Takes up to p_amount from a user's available balance for a correction. What the balance
-- cannot cover is booked to correction_losses. The other side is p_to (credited p_amount).
-- Returns the shortfall.
create function private.take_back(
  p_type text, p_key text, p_user uuid, p_amount numeric, p_to bigint, p_reason text, p_trade_id bigint
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  taken numeric := least(p_amount, greatest(private.available_balance(p_user), 0));
begin
  if p_amount <= 0 then
    return 0;
  end if;
  perform private.post_trade_movement(p_type, p_key,
    private.entry(private.ledger_account('available', p_user), taken)
      || private.entry(private.ledger_account('correction_losses'), p_amount - taken)
      || private.entry(p_to, -p_amount),
    p_reason, p_trade_id);
  return p_amount - taken;
end;
$$;

-- Locks every account a closing or a correction can touch, in id order, before any of them
-- moves: the platform's three and each participant's and referrer's.
create function private.lock_settlement_accounts(p_users uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.ledger_accounts a
  where (a.owner_id is null and a.code in ('trading_account', 'platform_revenue', 'correction_losses'))
     or (a.owner_id = any (p_users) and a.code in ('available', 'in_trades'))
  order by a.id
  for update;
end;
$$;

-- Records a proof file already uploaded under the trade's folder.
create function private.attach_proof(p_trade_id bigint, p_object_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_object_path is null
    or p_object_path !~ ('^' || p_trade_id::text || '/[A-Za-z0-9_-]{1,64}\.(png|jpg|jpeg|webp|pdf)$')
  then
    raise exception 'A proof is a file in the trade''s own folder' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'trade-proofs' and o.name = p_object_path) then
    raise exception 'Upload the proof file first' using errcode = 'no_data_found';
  end if;
  insert into public.trade_proofs (trade_id, object_path, created_by)
  values (p_trade_id, p_object_path, auth.uid());
  perform private.audit('trade.attach_proof', 'trade', p_trade_id::text, null,
    pg_catalog.jsonb_build_object('object_path', p_object_path), null);
end;
$$;

-- Admin actions ------------------------------------------------------------------------

-- What a result would give each participant, before it is confirmed. For a closed trade it
-- also shows what a correction would change and what a user's balance may not cover.
create function public.preview_trade_result(p_trade_id bigint, p_result_percent text)
returns table (
  participation_id bigint,
  email text,
  amount text,
  profit text,
  loss text,
  fee text,
  first_share text,
  second_share text,
  net text,
  returned text,
  change text,
  shortfall text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  percent numeric := private.parse_result_percent(p_result_percent);
  current_version integer;
begin
  perform private.require_permission('trades.manage');
  select * into trade from public.trades t where t.id = p_trade_id;
  if not found then
    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';
  end if;
  if trade.status not in ('executed', 'closed') then
    raise exception 'Only an executed or closed trade has a result' using errcode = 'PT409';
  end if;
  current_version := private.trade_version(trade.id);

  return query
    select n.participation_id, u.email::text, n.amount::numeric(20, 6)::text,
      n.profit::numeric(20, 6)::text, n.loss::numeric(20, 6)::text, n.fee::numeric(20, 6)::text,
      n.first_amount::numeric(20, 6)::text, n.second_amount::numeric(20, 6)::text,
      (n.profit - n.loss - n.fee)::numeric(20, 6)::text,
      (n.amount + n.profit - n.loss - n.fee)::numeric(20, 6)::text,
      c.change::numeric(20, 6)::text,
      greatest(0, -c.change - coalesce(private.available_balance(n.user_id), 0))::numeric(20, 6)::text
    from private.compute_lines(trade, percent) n
    left join auth.users u on u.id = n.user_id
    left join public.trade_settlement_lines o
      on o.participation_id = n.participation_id and o.version = current_version
    cross join lateral (
      select case when o.id is null then n.profit - n.loss - n.fee
        else (n.profit - n.loss - n.fee) - (o.profit - o.loss - o.fee) end as change
    ) c
    order by n.participation_id;
end;
$$;

-- Closes an executed trade with its real result and pays every participant in one go.
-- Needs a fresh two-factor code. Returns how many participants were settled.
create function public.close_trade(
  p_trade_id bigint,
  p_result_percent text,
  p_over_limit_reason text,
  p_note_ar text,
  p_note_en text,
  p_proof_path text,
  p_request_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  changed public.trades;
  percent numeric;
  line record;
  settled integer := 0;
  users uuid[];
  key text;
  trading bigint := private.ledger_account('trading_account');
  revenue bigint := private.ledger_account('platform_revenue');
  sum_amount numeric := 0;
  sum_profit numeric := 0;
  sum_loss numeric := 0;
  sum_fee numeric := 0;
  sum_referral numeric := 0;
begin
  perform private.require_permission('trades.manage', true);
  if private.trade_action_seen(p_request_id, p_trade_id, 'close') then
    return (select count(*)::integer from public.trade_participations
            where trade_id = p_trade_id and status = 'closed');
  end if;
  percent := private.parse_result_percent(p_result_percent);

  select * into trade from public.trades t where t.id = p_trade_id for update;
  if not found then
    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';
  end if;
  if trade.status <> 'executed' then
    raise exception 'Only an executed trade can be closed; this one is %', trade.status
      using errcode = 'PT409', hint = 'not_executed';
  end if;
  if -percent > trade.max_loss_percent
    and coalesce(pg_catalog.char_length(pg_catalog.btrim(p_over_limit_reason)), 0) < 3
  then
    raise exception 'The loss is above the declared max-loss of % percent: give the reason', trade.max_loss_percent
      using errcode = 'invalid_parameter_value', hint = 'over_limit';
  end if;

  perform 1 from public.trade_participations p
  where p.trade_id = trade.id and p.status = 'active'
  order by p.id
  for update;

  select coalesce(pg_catalog.array_agg(distinct u), '{}') into users
  from private.compute_lines(trade, percent) l
  cross join lateral unnest(array[l.user_id, l.first_user, l.second_user]) as u
  where u is not null;
  perform private.lock_settlement_accounts(users);

  for line in select * from private.compute_lines(trade, percent) loop
    key := 'trade-close:' || line.participation_id::text || ':';
    perform private.post_trade_movement('trade_return', key || 'return',
      private.entry(private.ledger_account('in_trades', line.user_id), line.amount)
        || private.entry(private.ledger_account('available', line.user_id), -line.amount),
      null, trade.id);
    perform private.post_trade_movement('trade_profit', key || 'profit',
      private.entry(trading, line.profit)
        || private.entry(private.ledger_account('available', line.user_id), -line.profit),
      null, trade.id);
    perform private.post_trade_movement('trade_loss', key || 'loss',
      private.entry(private.ledger_account('available', line.user_id), line.loss)
        || private.entry(trading, -line.loss),
      null, trade.id);
    perform private.post_trade_movement('performance_fee', key || 'fee',
      private.entry(private.ledger_account('available', line.user_id), line.fee)
        || private.entry(revenue, -line.fee),
      null, trade.id);
    perform private.post_trade_movement('referral_share_first', key || 'first',
      private.entry(revenue, line.first_amount)
        || private.entry(private.ledger_account('available', line.first_user), -line.first_amount),
      null, trade.id);
    perform private.post_trade_movement('referral_share_second', key || 'second',
      private.entry(revenue, line.second_amount)
        || private.entry(private.ledger_account('available', line.second_user), -line.second_amount),
      null, trade.id);

    insert into public.trade_settlement_lines (
      trade_id, participation_id, user_id, version, result_percent, amount, fee_percent,
      profit, loss, fee, first_user, first_percent, first_amount, second_user, second_percent, second_amount
    ) values (
      trade.id, line.participation_id, line.user_id, 0, percent, line.amount, line.fee_percent,
      line.profit, line.loss, line.fee, line.first_user, line.first_percent, line.first_amount,
      line.second_user, line.second_percent, line.second_amount
    );
    update public.trade_participations set status = 'closed' where id = line.participation_id;

    insert into public.notification_outbox (user_id, event, payload, dedupe_key)
    values (line.user_id, 'trade.closed',
      pg_catalog.jsonb_build_object(
        'trade_id', trade.id, 'result_percent', percent::text, 'amount', line.amount::numeric(20, 6)::text,
        'profit', line.profit::numeric(20, 6)::text, 'loss', line.loss::numeric(20, 6)::text,
        'fee', line.fee::numeric(20, 6)::text,
        'returned', (line.amount + line.profit - line.loss - line.fee)::numeric(20, 6)::text),
      'trade-closed:' || trade.id::text || ':' || line.user_id::text)
    on conflict (dedupe_key) do nothing;
    if line.first_amount > 0 then
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (line.first_user, 'referral.share',
        pg_catalog.jsonb_build_object('trade_id', trade.id, 'generation', 1,
          'amount', line.first_amount::numeric(20, 6)::text),
        'referral-share:' || line.participation_id::text || ':first')
      on conflict (dedupe_key) do nothing;
    end if;
    if line.second_amount > 0 then
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (line.second_user, 'referral.share',
        pg_catalog.jsonb_build_object('trade_id', trade.id, 'generation', 2,
          'amount', line.second_amount::numeric(20, 6)::text),
        'referral-share:' || line.participation_id::text || ':second')
      on conflict (dedupe_key) do nothing;
    end if;
    settled := settled + 1;
    sum_amount := sum_amount + line.amount;
    sum_profit := sum_profit + line.profit;
    sum_loss := sum_loss + line.loss;
    sum_fee := sum_fee + line.fee;
    sum_referral := sum_referral + line.first_amount + line.second_amount;
  end loop;

  update public.trades
  set status = 'closed', closed_at = pg_catalog.now(), result_percent = percent,
    over_limit_reason = case when -percent > trade.max_loss_percent
      then pg_catalog.btrim(p_over_limit_reason) end,
    result_note_ar = nullif(pg_catalog.btrim(p_note_ar), ''),
    result_note_en = nullif(pg_catalog.btrim(p_note_en), '')
  where id = trade.id
  returning * into changed;

  if nullif(pg_catalog.btrim(p_proof_path), '') is not null then
    perform private.attach_proof(trade.id, pg_catalog.btrim(p_proof_path));
  end if;

  insert into public.trade_actions (request_id, trade_id, action, created_by)
  values (p_request_id, trade.id, 'close', auth.uid());
  perform private.audit('trade.close', 'trade', trade.id::text,
    pg_catalog.to_jsonb(trade), pg_catalog.to_jsonb(changed) || pg_catalog.jsonb_build_object('totals', pg_catalog.jsonb_build_object(
      'participants', settled, 'amount', sum_amount::numeric(20, 6)::text,
      'profit', sum_profit::numeric(20, 6)::text, 'loss', sum_loss::numeric(20, 6)::text,
      'fee', sum_fee::numeric(20, 6)::text, 'referral', sum_referral::numeric(20, 6)::text)),
    changed.over_limit_reason);
  return settled;
end;
$$;

-- Corrects a closed trade's result. Every line is computed again with the right percent and
-- the difference is booked as new transactions; the original ones stay. Needs a reason and
-- a fresh two-factor code. Returns how many participants' amounts changed.
create function public.correct_trade_result(
  p_trade_id bigint,
  p_result_percent text,
  p_reason text,
  p_request_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
  percent numeric;
  previous numeric;
  new_version integer;
  line record;
  prev public.trade_settlement_lines;
  users uuid[];
  key text;
  trading bigint := private.ledger_account('trading_account');
  revenue bigint := private.ledger_account('platform_revenue');
  d_result numeric;
  d_fee numeric;
  d_first numeric;
  d_second numeric;
  short_user numeric;
  short_first numeric;
  short_second numeric;
  changed integer := 0;
  shortfall_total numeric := 0;
begin
  perform private.require_permission('trades.manage', true);
  if private.trade_action_seen(p_request_id, p_trade_id, 'correct') then
    return (select count(*)::integer from public.trade_settlement_lines l
            where l.trade_id = p_trade_id and l.version = private.trade_version(p_trade_id));
  end if;
  perform private.require_reason(p_reason);
  percent := private.parse_result_percent(p_result_percent);

  select * into trade from public.trades t where t.id = p_trade_id for update;
  if not found then
    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';
  end if;
  if trade.status <> 'closed' then
    raise exception 'Only a closed trade''s result can be corrected; this one is %', trade.status
      using errcode = 'PT409', hint = 'not_closed';
  end if;
  previous := private.trade_result_percent(trade);
  if percent = previous then
    raise exception 'The result is already % percent', previous using errcode = 'PT409', hint = 'same_result';
  end if;
  new_version := private.trade_version(trade.id) + 1;

  select coalesce(pg_catalog.array_agg(distinct u), '{}') into users
  from private.compute_lines(trade, percent) l
  cross join lateral unnest(array[l.user_id, l.first_user, l.second_user]) as u
  where u is not null;
  perform private.lock_settlement_accounts(users);

  insert into public.trade_corrections (trade_id, version, result_percent, reason, created_by)
  values (trade.id, new_version, percent, pg_catalog.btrim(p_reason), auth.uid());

  for line in select * from private.compute_lines(trade, percent) loop
    select * into prev from public.trade_settlement_lines l
    where l.participation_id = line.participation_id and l.version = new_version - 1;
    key := 'trade-correct:' || trade.id::text || ':' || new_version::text || ':'
      || line.participation_id::text || ':';
    d_result := (line.profit - line.loss) - (prev.profit - prev.loss);
    d_fee := line.fee - prev.fee;
    d_first := line.first_amount - prev.first_amount;
    d_second := line.second_amount - prev.second_amount;
    short_user := 0;
    short_first := 0;
    short_second := 0;

    -- Money back to the user first, so what is taken next can use it.
    if d_fee < 0 then
      perform private.post_trade_movement('performance_fee_correction', key || 'fee',
        private.entry(revenue, -d_fee)
          || private.entry(private.ledger_account('available', line.user_id), d_fee),
        p_reason, trade.id);
    end if;
    if d_first < 0 then
      short_first := private.take_back('referral_first_correction', key || 'first',
        line.first_user, -d_first, revenue, p_reason, trade.id);
    end if;
    if d_second < 0 then
      short_second := private.take_back('referral_second_correction', key || 'second',
        line.second_user, -d_second, revenue, p_reason, trade.id);
    end if;
    if d_result > 0 then
      perform private.post_trade_movement('trade_result_correction', key || 'result',
        private.entry(trading, d_result)
          || private.entry(private.ledger_account('available', line.user_id), -d_result),
        p_reason, trade.id);
    elsif d_result < 0 then
      short_user := private.take_back('trade_result_correction', key || 'result',
        line.user_id, -d_result, trading, p_reason, trade.id);
    end if;
    if d_fee > 0 then
      short_user := short_user + private.take_back('performance_fee_correction', key || 'fee',
        line.user_id, d_fee, revenue, p_reason, trade.id);
    end if;
    if d_first > 0 then
      perform private.post_trade_movement('referral_first_correction', key || 'first',
        private.entry(revenue, d_first)
          || private.entry(private.ledger_account('available', line.first_user), -d_first),
        p_reason, trade.id);
    end if;
    if d_second > 0 then
      perform private.post_trade_movement('referral_second_correction', key || 'second',
        private.entry(revenue, d_second)
          || private.entry(private.ledger_account('available', line.second_user), -d_second),
        p_reason, trade.id);
    end if;

    insert into public.trade_settlement_lines (
      trade_id, participation_id, user_id, version, result_percent, amount, fee_percent,
      profit, loss, fee, first_user, first_percent, first_amount, second_user, second_percent, second_amount,
      user_shortfall, first_shortfall, second_shortfall
    ) values (
      trade.id, line.participation_id, line.user_id, new_version, percent, line.amount, line.fee_percent,
      line.profit, line.loss, line.fee, line.first_user, line.first_percent, line.first_amount,
      line.second_user, line.second_percent, line.second_amount,
      short_user, short_first, short_second
    );
    shortfall_total := shortfall_total + short_user + short_first + short_second;

    if d_result - d_fee <> 0 then
      changed := changed + 1;
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (line.user_id, 'trade.corrected',
        pg_catalog.jsonb_build_object(
          'trade_id', trade.id, 'version', new_version, 'result_percent', percent::text,
          'change', (d_result - d_fee)::numeric(20, 6)::text, 'reason', pg_catalog.btrim(p_reason)),
        'trade-corrected:' || trade.id::text || ':' || new_version::text || ':' || line.user_id::text)
      on conflict (dedupe_key) do nothing;
    end if;
    if d_first <> 0 then
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (line.first_user, 'referral.share_corrected',
        pg_catalog.jsonb_build_object('trade_id', trade.id, 'generation', 1,
          'change', d_first::numeric(20, 6)::text, 'reason', pg_catalog.btrim(p_reason)),
        'referral-corrected:' || line.participation_id::text || ':' || new_version::text || ':first')
      on conflict (dedupe_key) do nothing;
    end if;
    if d_second <> 0 then
      insert into public.notification_outbox (user_id, event, payload, dedupe_key)
      values (line.second_user, 'referral.share_corrected',
        pg_catalog.jsonb_build_object('trade_id', trade.id, 'generation', 2,
          'change', d_second::numeric(20, 6)::text, 'reason', pg_catalog.btrim(p_reason)),
        'referral-corrected:' || line.participation_id::text || ':' || new_version::text || ':second')
      on conflict (dedupe_key) do nothing;
    end if;
  end loop;

  insert into public.trade_actions (request_id, trade_id, action, created_by)
  values (p_request_id, trade.id, 'correct', auth.uid());
  perform private.audit('trade.correct', 'trade', trade.id::text,
    pg_catalog.jsonb_build_object('result_percent', previous::text, 'version', new_version - 1),
    pg_catalog.jsonb_build_object('result_percent', percent::text, 'version', new_version,
      'shortfall', shortfall_total::numeric(20, 6)::text),
    pg_catalog.btrim(p_reason));
  return changed;
end;
$$;

-- Records a proof uploaded to the trade's folder, for an executed or closed trade.
create function public.attach_trade_proof(p_trade_id bigint, p_object_path text, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade public.trades;
begin
  perform private.require_permission('trades.manage');
  if private.trade_action_seen(p_request_id, p_trade_id, 'attach_proof') then
    return;
  end if;
  select * into trade from public.trades t where t.id = p_trade_id for update;
  if not found then
    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';
  end if;
  if trade.status not in ('executed', 'closed') then
    raise exception 'A proof belongs to an executed or closed trade' using errcode = 'PT409';
  end if;
  perform private.attach_proof(trade.id, pg_catalog.btrim(p_object_path));
  insert into public.trade_actions (request_id, trade_id, action, created_by)
  values (p_request_id, trade.id, 'attach_proof', auth.uid());
end;
$$;

-- Reading ------------------------------------------------------------------------------

-- Each participant's line as it stands now (the latest version). Admins only.
create function public.admin_trade_result(p_trade_id bigint)
returns table (
  participation_id bigint,
  email text,
  amount text,
  profit text,
  loss text,
  fee text,
  first_share text,
  second_share text,
  net text,
  returned text,
  shortfall text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('trades.manage');
  return query
    select l.participation_id, u.email::text, l.amount::text, l.profit::text, l.loss::text, l.fee::text,
      l.first_amount::text, l.second_amount::text,
      (l.profit - l.loss - l.fee)::numeric(20, 6)::text,
      (l.amount + l.profit - l.loss - l.fee)::numeric(20, 6)::text,
      coalesce((select sum(h.user_shortfall + h.first_shortfall + h.second_shortfall)
                from public.trade_settlement_lines h where h.participation_id = l.participation_id), 0)
        ::numeric(20, 6)::text
    from public.trade_settlement_lines l
    left join auth.users u on u.id = l.user_id
    where l.trade_id = p_trade_id and l.version = private.trade_version(p_trade_id)
    order by l.participation_id;
end;
$$;

-- A trade's corrections and proofs, oldest first. Admins only.
create function public.admin_trade_corrections(p_trade_id bigint)
returns table (version integer, result_percent text, reason text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('trades.manage');
  return query
    select c.version, c.result_percent::text, c.reason, c.created_at
    from public.trade_corrections c where c.trade_id = p_trade_id order by c.version;
end;
$$;

create function public.admin_trade_proofs(p_trade_id bigint)
returns table (object_path text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('trades.manage');
  return query
    select p.object_path, p.created_at from public.trade_proofs p
    where p.trade_id = p_trade_id order by p.id;
end;
$$;

-- The admin list, now with each trade's result and whether a proof is attached.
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
  proofs integer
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
      (select count(*)::integer from public.trade_proofs p where p.trade_id = t.id)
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

-- The caller's trades, now with the result of the closed ones as it stands.
drop function public.get_my_trades();
create function public.get_my_trades()
returns table (
  participation_id bigint,
  trade_id bigint,
  instrument text,
  code text,
  phase text,
  amount text,
  status text,
  source text,
  fee_percent text,
  joined_at timestamptz,
  stop_loss_level text,
  max_loss_percent text,
  entry_closes_at timestamptz,
  closed_at timestamptz,
  result_percent text,
  profit text,
  loss text,
  fee text,
  net text,
  returned text,
  corrected boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, t.id, t.instrument, t.code, private.trade_phase(t), p.amount::text, p.status, p.source,
    p.fee_percent::text, p.joined_at,
    pg_catalog.rtrim(pg_catalog.rtrim(t.stop_loss_level::text, '0'), '.'),
    t.max_loss_percent::text, t.entry_closes_at,
    t.closed_at, l.result_percent::text, l.profit::text, l.loss::text, l.fee::text,
    (l.profit - l.loss - l.fee)::numeric(20, 6)::text,
    (l.amount + l.profit - l.loss - l.fee)::numeric(20, 6)::text,
    coalesce(l.version > 0, false)
  from public.trade_participations p
  join public.trades t on t.id = p.trade_id
  left join lateral (
    select * from public.trade_settlement_lines s
    where s.participation_id = p.id
    order by s.version desc
    limit 1
  ) l on true
  where p.user_id = private.require_user()
  order by p.joined_at desc, p.id desc;
$$;

-- Wallet totals: a correction counts in the total it corrects.
create or replace function public.get_my_wallet_stats()
returns table (
  deposits text,
  withdrawals text,
  trade_result text,
  trade_result_this_month text,
  performance_fees text,
  withdrawal_fees text,
  referral_rewards_gen1 text,
  referral_rewards_gen2 text,
  joining_rewards text,
  challenge_rewards text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  month_start timestamptz := pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC') at time zone 'UTC';
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;

  return query
  with movements as (
    select
      case t.type
        when 'trade_result_correction' then 'trade_result'
        when 'performance_fee_correction' then 'performance_fee'
        when 'referral_first_correction' then 'referral_reward_gen1'
        when 'referral_second_correction' then 'referral_reward_gen2'
        else ty.category
      end as category,
      t.created_at as created_at, -e.amount as amount
    from public.ledger_entries e
    join public.ledger_accounts a on a.id = e.account_id and a.owner_id = me
    join public.ledger_transactions t on t.id = e.transaction_id
    join public.ledger_transaction_types ty on ty.key = t.type
    -- Moves between a user's own balances (into a trade and back) are not money in or out.
    where ty.category <> 'platform' and ty.category <> 'trade'
  ),
  sums as (
    select
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'deposit'), 0) as s_deposits,
      coalesce(-pg_catalog.sum(m.amount) filter (where m.category = 'withdrawal'), 0) as s_withdrawals,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'trade_result'), 0) as s_trade,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'trade_result' and m.created_at >= month_start), 0) as s_trade_month,
      coalesce(-pg_catalog.sum(m.amount) filter (where m.category = 'performance_fee'), 0) as s_performance_fees,
      coalesce(-pg_catalog.sum(m.amount) filter (where m.category = 'withdrawal_fee'), 0) as s_withdrawal_fees,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'referral_reward_gen1'), 0) as s_gen1,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'referral_reward_gen2'), 0) as s_gen2,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'joining_reward'), 0) as s_joining,
      coalesce(pg_catalog.sum(m.amount) filter (where m.category = 'challenge_reward'), 0) as s_challenge
    from movements m
  )
  select
    s_deposits::numeric(20, 6)::text, s_withdrawals::numeric(20, 6)::text,
    s_trade::numeric(20, 6)::text, s_trade_month::numeric(20, 6)::text,
    s_performance_fees::numeric(20, 6)::text, s_withdrawal_fees::numeric(20, 6)::text,
    s_gen1::numeric(20, 6)::text, s_gen2::numeric(20, 6)::text,
    s_joining::numeric(20, 6)::text, s_challenge::numeric(20, 6)::text
  from sums;
end;
$$;

revoke all on function private.guard_trade_history() from public, anon, authenticated, service_role;
revoke all on function private.parse_result_percent(text) from public, anon, authenticated, service_role;
revoke all on function private.settle_amounts(numeric, numeric, numeric, numeric, numeric) from public, anon, authenticated, service_role;
revoke all on function private.trade_version(bigint) from public, anon, authenticated, service_role;
revoke all on function private.trade_result_percent(public.trades) from public, anon, authenticated, service_role;
revoke all on function private.compute_lines(public.trades, numeric) from public, anon, authenticated, service_role;
revoke all on function private.entry(bigint, numeric) from public, anon, authenticated, service_role;
revoke all on function private.post_trade_movement(text, text, jsonb, text, bigint) from public, anon, authenticated, service_role;
revoke all on function private.available_balance(uuid) from public, anon, authenticated, service_role;
revoke all on function private.take_back(text, text, uuid, numeric, bigint, text, bigint) from public, anon, authenticated, service_role;
revoke all on function private.lock_settlement_accounts(uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.attach_proof(bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.i_have_permission(text) from public, anon, authenticated, service_role;
revoke all on function public.preview_trade_result(bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.close_trade(bigint, text, text, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.correct_trade_result(bigint, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.attach_trade_proof(bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_trade_result(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_trade_corrections(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_trade_proofs(bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_trades(bigint) from public, anon, authenticated, service_role;
revoke all on function public.get_my_trades() from public, anon, authenticated, service_role;
-- Admins; each function checks the permission (and the fresh code) itself.
grant execute on function public.preview_trade_result(bigint, text) to authenticated;
grant execute on function public.close_trade(bigint, text, text, text, text, text, uuid) to authenticated;
grant execute on function public.correct_trade_result(bigint, text, text, uuid) to authenticated;
grant execute on function public.attach_trade_proof(bigint, text, uuid) to authenticated;
grant execute on function public.admin_trade_result(bigint) to authenticated;
grant execute on function public.admin_trade_corrections(bigint) to authenticated;
grant execute on function public.admin_trade_proofs(bigint) to authenticated;
grant execute on function public.admin_list_trades(bigint) to authenticated;
-- Every signed-in user: their own trades, and their own permissions (for storage policies).
grant execute on function public.get_my_trades() to authenticated;
grant execute on function public.i_have_permission(text) to authenticated;
