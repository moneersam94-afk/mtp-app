-- Admin powers, part 5 (approved by the owner on 2026-12-22, option A; no cap per adjustment,
-- the owner's decision the same day): the admin adds to or takes from a subscriber's
-- available balance.
--
-- It is one balanced ledger transaction against an account the admin picks from a fixed
-- list: owner capital, platform revenue or the marketing budget. No balance is ever written
-- directly. A fresh two-factor code and a reason; the subscriber is told the amount and the
-- reason, and sees the movement in their wallet as a correction. Never below zero: the
-- subscriber's available balance and the marketing budget refuse to go negative. Not on the
-- admin's own account nor on an account with a role. The same request id posts once.

-- Permission and movement type -------------------------------------------------------------

insert into public.permissions (key, description) values
  ('balances.adjust',
   'Add to or take from a subscriber''s available balance, with a reason and a fresh two-factor code.');

insert into public.ledger_transaction_types (key, description, category) values
  ('balance_adjustment',
   'An admin adds to or takes from a subscriber''s available balance, with a reason, against owner capital, platform revenue or the marketing budget.',
   'correction');

-- Notification ----------------------------------------------------------------------------

alter table public.notification_events disable trigger guard;
insert into public.notification_events (event, category, locked, in_app) values
  ('account.balance_adjusted', 'money', true, true);
alter table public.notification_events enable trigger guard;

-- The adjustment ---------------------------------------------------------------------------

-- p_direction: 'credit' adds to the subscriber, 'debit' takes from them. p_counter: where the
-- money comes from or goes to. Returns the ledger transaction.
create function public.admin_adjust_balance(p_user uuid, p_direction text, p_amount text,
  p_counter text, p_reason text, p_request_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text;
  amount numeric(20, 6);
  idempotency text := 'balance-adjustment:' || p_request_id::text;
  already boolean;
  user_account bigint;
  counter_account bigint;
  posted bigint;
begin
  perform private.require_permission('balances.adjust', true);
  if p_direction is null or p_direction not in ('credit', 'debit') then
    raise exception 'Unknown direction' using errcode = 'invalid_parameter_value', hint = 'direction';
  end if;
  if p_counter is null or p_counter not in ('owner_capital', 'platform_revenue', 'marketing_budget') then
    raise exception 'Unknown counter account' using errcode = 'invalid_parameter_value', hint = 'counter';
  end if;
  begin
    amount := private.parse_positive(p_amount, 'The amount', 6);
  -- Above what the ledger's amounts can hold, the assignment itself overflows.
  exception when invalid_parameter_value or numeric_value_out_of_range then
    raise exception 'The amount must be above zero, with at most six decimals'
      using errcode = 'invalid_parameter_value', hint = 'amount';
  end;
  if amount >= 100000000000000 then
    raise exception 'The amount is too large' using errcode = 'invalid_parameter_value', hint = 'amount';
  end if;
  -- Locks the profile, refuses the admin's own account and accounts with a role.
  why := private.require_account_action(p_user, p_reason, p_request_id);

  user_account := private.ledger_account('available', p_user);
  counter_account := private.ledger_account(p_counter);
  if user_account is null or counter_account is null then
    raise exception 'No such account' using errcode = 'no_data_found';
  end if;

  already := exists (select 1 from public.ledger_transactions t where t.idempotency_key = idempotency);
  if not already then
    perform 1 from public.ledger_accounts a where a.id in (user_account, counter_account)
      order by a.id for update;
    if p_direction = 'debit'
      and (select a.balance from public.ledger_accounts a where a.id = user_account) < amount then
      raise exception 'Not enough available balance' using errcode = 'check_violation', hint = 'balance';
    end if;
    if p_direction = 'credit' and p_counter = 'marketing_budget'
      and (select a.balance from public.ledger_accounts a where a.id = counter_account) < amount then
      raise exception 'Not enough in the marketing budget' using errcode = 'check_violation', hint = 'budget';
    end if;
  end if;

  -- A repeat returns the first transaction; the same id with a different request is refused.
  posted := private.post_transaction('balance_adjustment', idempotency,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account', user_account,
        'amount', (case when p_direction = 'credit' then -amount else amount end)::text),
      pg_catalog.jsonb_build_object('account', counter_account,
        'amount', (case when p_direction = 'credit' then amount else -amount end)::text)),
    why, 'user', p_user::text);
  if already then
    return posted;
  end if;

  insert into public.notification_outbox (user_id, event, payload, dedupe_key)
  values (p_user, 'account.balance_adjusted',
    pg_catalog.jsonb_build_object('transaction_id', posted, 'direction', p_direction,
      'amount', amount::text, 'reason', why),
    'account.balance_adjusted:' || posted::text);
  perform private.audit('subscriber.balance_adjusted', 'user', p_user::text, null,
    pg_catalog.jsonb_build_object('transaction_id', posted, 'direction', p_direction,
      'amount', amount::text, 'counter', p_counter), why);
  return posted;
end;
$$;

-- The adjustments made to one subscriber, newest first.
create function public.admin_list_balance_adjustments(p_user uuid)
returns table (
  transaction_id bigint,
  created_at timestamptz,
  direction text,
  amount text,
  counter text,
  reason text,
  actor_email text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('subscribers.read');
  return query
  select t.id, t.created_at,
    case when e.amount < 0 then 'credit' else 'debit' end,
    pg_catalog.abs(e.amount)::numeric(20, 6)::text,
    c.code, t.reason, u.email::text
  from public.ledger_transactions t
  join public.ledger_entries e on e.transaction_id = t.id
  join public.ledger_accounts a on a.id = e.account_id and a.owner_id = p_user and a.code = 'available'
  join public.ledger_entries ce on ce.transaction_id = t.id and ce.id <> e.id
  join public.ledger_accounts c on c.id = ce.account_id
  left join auth.users u on u.id = t.created_by
  where t.type = 'balance_adjustment' and t.reference_type = 'user' and t.reference_id = p_user::text
  order by t.id desc
  limit 100;
end;
$$;

-- Grants ----------------------------------------------------------------------------------

revoke all on function public.admin_adjust_balance(uuid, text, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_list_balance_adjustments(uuid) from public, anon, authenticated, service_role;

grant execute on function public.admin_adjust_balance(uuid, text, text, text, text, uuid) to authenticated;
grant execute on function public.admin_list_balance_adjustments(uuid) to authenticated;
