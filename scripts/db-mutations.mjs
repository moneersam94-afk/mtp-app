// Breaks the database code on purpose, one change at a time, and checks that the database
// tests notice every change. Runs in CI against the local Supabase database.
//
// Each mutation replaces one exact piece of a migration. The script refuses to run when a
// piece is missing or appears twice, so a mutation can never silently stop applying.

import { execSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const AUDIT = 'supabase/migrations/20261203100000_audit_log.sql';
const ROLES = 'supabase/migrations/20261203100100_roles.sql';
const SETTINGS = 'supabase/migrations/20261203100200_settings.sql';
const VALUES = 'supabase/migrations/20261203100300_settings_values.sql';
const PROFILES = 'supabase/migrations/20261204100000_profiles.sql';
const LEDGER = 'supabase/migrations/20261205100000_ledger.sql';
const DEPOSITS = 'supabase/migrations/20261206100000_deposits.sql';
const WALLET = 'supabase/migrations/20261207100000_wallet.sql';
const TRADES = 'supabase/migrations/20261208100000_trades.sql';
const LEDGER_OWNER = 'supabase/migrations/20261208090000_ledger_check_as_owner.sql';
const JOINS = 'supabase/migrations/20261209100000_trade_joins.sql';
const CLOSE = 'supabase/migrations/20261211100000_trade_close.sql';
const WITHDRAW = 'supabase/migrations/20261212100000_withdrawal_requests.sql';
const SENDING = 'supabase/migrations/20261213100000_withdrawal_sending.sql';
const KYC = 'supabase/migrations/20261214100000_kyc.sql';

const mutations = [
  [
    'the hash ignores the row before it',
    AUDIT,
    'prev_hash || pg_catalog.convert_to(',
    'pg_catalog.convert_to(',
  ],
  ['the caller can choose the actor', AUDIT, '  new.actor_id := auth.uid();\n', ''],
  ['the caller can choose the id', AUDIT, '  new.id := coalesce(last_entry.id, 0) + 1;\n', ''],
  [
    'the log can be deleted from',
    AUDIT,
    'before update or delete on public.audit_log',
    'before update on public.audit_log',
  ],
  [
    'the log can be truncated',
    AUDIT,
    'create trigger append_only_truncate\n  before truncate on public.audit_log\n  for each statement execute function private.audit_log_is_append_only();\n',
    '',
  ],
  [
    'the chain check skips the hash',
    AUDIT,
    '      or entry.hash <> private.audit_hash(entry.prev_hash, entry)\n',
    '',
  ],
  [
    'role changes are not audited',
    ROLES,
    'create trigger audit after insert or update or delete on public.user_roles',
    'create trigger audit after insert or update on public.user_roles',
  ],
  [
    'a second factor is not needed',
    ROLES,
    "return coalesce(auth.jwt() ->> 'aal', '') = 'aal2'\n    and",
    'return',
  ],
  [
    'an inactive role still counts',
    ROLES,
    'join public.roles r on r.key = ur.role_key and r.is_active',
    'join public.roles r on r.key = ur.role_key',
  ],
  ['a code stays fresh for fifty minutes', ROLES, 'select 300;', 'select 3000;'],
  ['a future code time is trusted', ROLES, 'age < -60 or ', ''],
  [
    'the last owner can be removed',
    ROLES,
    "where role_key = 'owner' and user_id <> old.user_id",
    "where role_key = 'owner'",
  ],
  [
    'the owner can lose a permission',
    ROLES,
    "    if old.role_key = 'owner' then\n      raise exception 'The owner role keeps every permission'",
    "    if false then\n      raise exception 'The owner role keeps every permission'",
  ],
  [
    'a new permission skips the owner',
    ROLES,
    "  insert into public.role_permissions (role_key, permission_key) values ('owner', new.key);\n",
    '',
  ],
  [
    'the first-owner shortcut works twice',
    ROLES,
    "  if exists (select 1 from public.user_roles where role_key = 'owner') then\n    raise exception 'An owner already exists'",
    "  if false then\n    raise exception 'An owner already exists'",
  ],
  [
    'reading needs no permission',
    SETTINGS,
    "  perform private.require_permission('settings.read');\n",
    '',
  ],
  [
    'changing needs no fresh code',
    SETTINGS,
    "private.require_permission('settings.write', true)",
    "private.require_permission('settings.write')",
  ],
  [
    'a change can take effect in the past',
    SETTINGS,
    '  if new.effective_at < pg_catalog.now() then',
    "  if new.effective_at < pg_catalog.now() - interval '1 day' then",
  ],
  [
    'a fee can go up without a notice period',
    SETTINGS,
    '      if notice is null then',
    '      if false then',
  ],
  [
    'a fee can go up inside the notice period',
    SETTINGS,
    'if new.effective_at < pg_catalog.now() + notice then',
    'if new.effective_at < pg_catalog.now() then',
  ],
  [
    'a version can be slipped in before a later one',
    SETTINGS,
    'and effective_at >= new.effective_at',
    'and effective_at = new.effective_at',
  ],
  [
    'a repeated request is applied again',
    SETTINGS,
    '  if exists (select 1 from public.setting_versions v where v.request_id = p_request_id) then',
    '  if false then',
  ],
  [
    'a stale reading is accepted',
    SETTINGS,
    "    if latest_id is distinct from (change ->> 'expected_version')::bigint then",
    '    if false then',
  ],
  ['seven decimals are accepted', SETTINGS, '(\\.[0-9]{1,6})?$', '(\\.[0-9]{1,7})?$'],
  [
    'a range is not enforced',
    SETTINGS,
    '    if number < definition.min_value or number > definition.max_value then',
    '    if false then',
  ],
  [
    'unlimited is allowed everywhere',
    SETTINGS,
    '      if not definition.allows_unlimited then',
    '      if false then',
  ],
  [
    'unlimited is read as a number',
    SETTINGS,
    "  if value = '\"unlimited\"'::jsonb then\n    raise exception 'Setting % is unlimited'",
    "  if false then\n    raise exception 'Setting % is unlimited'",
  ],
  ['levels may overlap', SETTINGS, '    if lower_value >= upper_value then', '    if false then'],
  [
    'referral shares may take the whole fee',
    SETTINGS,
    '    if lower_value + upper_value >= 100 then',
    '    if lower_value + upper_value > 100 then',
  ],
  [
    'versions can be edited',
    SETTINGS,
    'create trigger append_only before update or delete on public.setting_versions',
    'create trigger append_only before delete on public.setting_versions',
  ],
  [
    'the audit shows the wrong old value',
    SETTINGS,
    'and v.effective_at < new.effective_at',
    'and v.effective_at <= new.effective_at',
  ],
  [
    'a missing feature value is ignored',
    SETTINGS,
    '      and private.setting_value(r.setting_key) is null',
    '      and false',
  ],
  [
    'anyone may call the settings API',
    SETTINGS,
    'grant execute on function public.get_settings() to authenticated;',
    'grant execute on function public.get_settings() to authenticated, anon;',
  ],
  [
    'an approved value has a typo',
    VALUES,
    "'Withdrawal fee, booked to platform revenue.', '\"4\"'",
    "'Withdrawal fee, booked to platform revenue.', '\"5\"'",
  ],
  [
    'a missing value gets a default',
    VALUES,
    "'Most a user may withdraw per UTC day, for every user.', null",
    "'Most a user may withdraw per UTC day, for every user.', '\"1000\"'",
  ],
  [
    'deposits open before withdrawals',
    VALUES,
    "select 'deposits', setting_key from public.feature_requirements where feature = 'withdrawals';",
    "select 'deposits', setting_key from public.feature_requirements where false;",
  ],
  [
    'a fee goes up without notice',
    VALUES,
    "('withdrawals.fee', 'withdrawals', 'decimal', 'percent', 0, 100, false, true,",
    "('withdrawals.fee', 'withdrawals', 'decimal', 'percent', 0, 100, false, false,",
  ],
  [
    'an account gets no profile',
    PROFILES,
    'create trigger create_profile after insert on auth.users\n  for each row execute function private.create_profile();\n',
    '',
  ],
  [
    'codes may contain look-alikes',
    PROFILES,
    "alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';",
    "alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTUVWX';",
  ],
  [
    'a settled referrer can change',
    PROFILES,
    '  if old.referral_settled_at is not null and (',
    '  if false and (',
  ],
  [
    'profiles can be deleted',
    PROFILES,
    "  if tg_op in ('DELETE', 'TRUNCATE') then",
    '  if false then',
  ],
  ['a code can change', PROFILES, '    or new.referral_code <> old.referral_code\n', ''],
  [
    'a second call decides again',
    PROFILES,
    "  if me.referral_settled_at is not null then\n    return 'already_settled';",
    "  if false then\n    return 'already_settled';",
  ],
  [
    'an unknown code binds nobody but says bound',
    PROFILES,
    "    if not found then\n      outcome := 'invalid';",
    "    if false then\n      outcome := 'invalid';",
  ],
  [
    'an account can refer itself',
    PROFILES,
    "    elsif referrer.id = me.id then\n      outcome := 'self';",
    "    elsif false then\n      outcome := 'self';",
  ],
  [
    'two accounts can refer each other',
    PROFILES,
    'select 1 from above where id = me.id',
    'select 1 from above where false',
  ],
  [
    'the window is never checked',
    PROFILES,
    '  if pg_catalog.now() - me.created_at > private.referral_binding_window() then',
    '  if false then',
  ],
  ['the window is a day', PROFILES, "select interval '1 hour';", "select interval '1 day';"],
  [
    'case and spaces break a code',
    PROFILES,
    "pg_catalog.upper(pg_catalog.btrim(coalesce(p_code, '')))",
    "coalesce(p_code, '')",
  ],
  [
    'a code-less sign-up stays open',
    PROFILES,
    '    referral_settled_at = pg_catalog.now()\n',
    "    referral_settled_at = case when outcome = 'bound' then pg_catalog.now() end\n",
  ],
  [
    'visitors may settle a referrer',
    PROFILES,
    'grant execute on function public.settle_referral(text) to authenticated;',
    'grant execute on function public.settle_referral(text) to authenticated, anon;',
  ],
  [
    'an unbalanced transaction is accepted',
    LEDGER,
    "  if total <> 0 then\n    raise exception 'The entries must sum to zero",
    "  if false then\n    raise exception 'The entries must sum to zero",
  ],
  [
    'one entry is enough',
    LEDGER,
    '    or pg_catalog.jsonb_array_length(p_entries) < 2\n',
    '    or pg_catalog.jsonb_array_length(p_entries) < 1\n',
  ],
  [
    'a seventh decimal is accepted',
    LEDGER,
    "!~ '^-?[0-9]{1,14}(\\.[0-9]{1,6})?$'",
    "!~ '^-?[0-9]{1,14}(\\.[0-9]{1,7})?$'",
  ],
  [
    'an amount may be a JSON number',
    LEDGER,
    "      or pg_catalog.jsonb_typeof(entry -> 'amount') is distinct from 'string'\n",
    '',
  ],
  [
    'a user can overdraw',
    LEDGER,
    '  where a.non_negative\n    and a.balance + private.ledger_sign',
    '  where false\n    and a.balance + private.ledger_sign',
  ],
  [
    'balances are checked without locking them',
    LEDGER,
    '  order by a.id\n  for update;\n',
    '  order by a.id;\n',
  ],
  [
    'a repeated request is refused',
    LEDGER,
    '    if existing.fingerprint = print then\n      return existing.id;',
    '    if false then\n      return existing.id;',
  ],
  [
    'a reused key with another request is accepted',
    LEDGER,
    '    if existing.fingerprint = print then\n      return existing.id;',
    '    if true then\n      return existing.id;',
  ],
  [
    'entries can be edited',
    LEDGER,
    'create trigger guard before insert or update or delete on public.ledger_entries',
    'create trigger guard before insert or delete on public.ledger_entries',
  ],
  [
    'the ledger can be written directly',
    LEDGER,
    '    if not private.ledger_is_posting() then\n      raise exception',
    '    if false then\n      raise exception',
  ],
  [
    'a balance can be set directly',
    LEDGER,
    '  if new.balance is distinct from old.balance and not private.ledger_is_posting() then',
    '  if false then',
  ],
  [
    'a correction needs no reason',
    LEDGER,
    'coalesce(pg_catalog.char_length(pg_catalog.btrim(reason)), 0) >= 3',
    'true',
  ],
  [
    'the commit-time balance check is gone',
    LEDGER,
    "  if lines < 2 or total <> 0 then\n    raise exception 'Ledger transaction % does not balance",
    "  if false then\n    raise exception 'Ledger transaction % does not balance",
  ],
  [
    'a liability grows with a debit',
    LEDGER,
    "case when kind in ('asset', 'expense') then 1 else -1 end",
    "case when kind in ('asset', 'expense') then 1 else 1 end",
  ],
  [
    'the health check misses a wrong balance',
    LEDGER,
    '  where a.balance <> s.total\n',
    '  where false\n',
  ],
  [
    'the marketing budget may go below zero',
    LEDGER,
    "  ('marketing_budget', 'equity', true),",
    "  ('marketing_budget', 'equity', false),",
  ],
  [
    'anyone may read balances',
    LEDGER,
    'grant execute on function public.get_my_balances() to authenticated;',
    'grant execute on function public.get_my_balances() to authenticated, anon;',
  ],
  [
    "a user sees others' money",
    LEDGER,
    '    where a.owner_id = me\n',
    '    where a.owner_id is not null\n',
  ],
  [
    'a user gets no ledger accounts',
    LEDGER,
    'create trigger create_ledger_accounts after insert on public.profiles\n  for each row execute function private.create_user_ledger_accounts();\n',
    '',
  ],
  [
    'deposits are credited while settings are missing',
    DEPOSITS,
    "    if exists (select private.missing_settings('deposits')) then",
    '    if false then',
  ],
  [
    'the minimum is not enforced',
    DEPOSITS,
    "    elsif v_amount < private.setting_numeric('deposits.min_amount') then",
    '    elsif false then',
  ],
  [
    'the minimum itself is held',
    DEPOSITS,
    "    elsif v_amount < private.setting_numeric('deposits.min_amount') then",
    "    elsif v_amount <= private.setting_numeric('deposits.min_amount') then",
  ],
  [
    'the review threshold is not enforced',
    DEPOSITS,
    "    elsif v_amount > private.setting_numeric('aml.review_threshold') then",
    '    elsif false then',
  ],
  [
    'a wrong coin is credited',
    DEPOSITS,
    "  elsif owner_address.currency <> p_currency then\n    reason := 'wrong_asset';",
    "  elsif false then\n    reason := 'wrong_asset';",
  ],
  [
    'custody is booked without the fee',
    DEPOSITS,
    "        'amount', (v_amount - v_fee)::text),",
    "        'amount', v_amount::text),",
  ],
  [
    'a repeated notification is processed again',
    DEPOSITS,
    '  if found then\n    if existing.address = p_address',
    '  if false then\n    if existing.address = p_address',
  ],
  [
    'a known payment accepts another amount',
    DEPOSITS,
    '      and existing.reported_amount = p_amount\n',
    '',
  ],
  [
    'a held deposit goes to the user',
    DEPOSITS,
    "        case when reason is null then private.ledger_account('available', owner_address.user_id)",
    "        case when true then private.ledger_account('available', owner_address.user_id)",
  ],
  [
    'releasing needs no fresh code',
    DEPOSITS,
    "private.require_permission('deposits.review', true)",
    "private.require_permission('deposits.review', false)",
  ],
  [
    'a deposit can be released twice',
    DEPOSITS,
    "  if deposit.status <> 'held' then",
    '  if false then',
  ],
  [
    'a release is not audited under its name',
    DEPOSITS,
    "    'deposit.release', 'deposit', deposit.id::text,",
    "    'deposit.released', 'deposit', deposit.id::text,",
  ],
  [
    'a deposit can be edited',
    DEPOSITS,
    '      new.reported_amount, new.tx_hash, new.received_at, new.ledger_transaction_id, new.created_at)',
    '      old.reported_amount, new.tx_hash, new.received_at, new.ledger_transaction_id, new.created_at)',
  ],
  [
    'signed-in users can record deposits',
    DEPOSITS,
    'grant execute on function public.record_deposit(text, text, text, text, text, text, text, timestamptz) to service_role;',
    'grant execute on function public.record_deposit(text, text, text, text, text, text, text, timestamptz) to service_role, authenticated;',
  ],
  [
    'releasing needs no reason',
    DEPOSITS,
    "  if coalesce(pg_catalog.char_length(pg_catalog.btrim(p_reason)), 0) < 3 then\n    raise exception 'A reason is required' using errcode = 'invalid_parameter_value';\n  end if;\n  if p_request_id is null then",
    "  if false then\n    raise exception 'A reason is required' using errcode = 'invalid_parameter_value';\n  end if;\n  if p_request_id is null then",
  ],
  ['an address can move to another user', DEPOSITS, '      or old.user_id is not null\n', ''],
  [
    'an address is given while deposits are closed',
    DEPOSITS,
    "  perform private.require_feature('deposits');\n\n  select * into mine",
    '\n  select * into mine',
  ],
  [
    'a taken address is given again',
    DEPOSITS,
    "    where a.provider = 'self' and a.currency = 'usdt_bep20' and a.user_id is null\n",
    "    where a.provider = 'self' and a.currency = 'usdt_bep20'\n",
  ],
  [
    'the pool is used out of order',
    DEPOSITS,
    '    order by a.derivation_index\n    limit 1',
    '    order by a.derivation_index desc\n    limit 1',
  ],
  [
    'an unassigned pool address credits someone',
    DEPOSITS,
    '  if not found or owner_address.user_id is null then',
    '  if not found then',
  ],
  [
    'imported addresses keep their capitals',
    DEPOSITS,
    "pg_catalog.lower(item ->> 'address')\n  from",
    "item ->> 'address'\n  from",
  ],
  [
    'an address in capitals is not found',
    DEPOSITS,
    'a.address = pg_catalog.lower(p_address)',
    'a.address = p_address',
  ],
  [
    'the cursor can skip blocks',
    DEPOSITS,
    '    and (last_block = p_from - 1 or',
    '    and (last_block < p_from or',
  ],
  ['the cursor can go back', DEPOSITS, '  if p_to < p_from - 1 then', '  if false then'],
  [
    'imports are not audited under their name',
    DEPOSITS,
    "    'deposit_addresses.import', 'deposit_addresses', null, null,",
    "    'deposit_addresses.imported', 'deposit_addresses', null, null,",
  ],
  [
    'users may move the watcher cursor',
    DEPOSITS,
    'grant execute on function public.watcher_advance(bigint, bigint) to service_role;',
    'grant execute on function public.watcher_advance(bigint, bigint) to service_role, authenticated;',
  ],
  [
    'the gateway fee stays',
    DEPOSITS,
    "values ('deposits.gateway_fee', '\"0\"', pg_catalog.now(),",
    "values ('deposits.gateway_fee', '\"0.5\"', pg_catalog.now(),",
  ],
  [
    'deposits still need a confirmation count',
    DEPOSITS,
    "delete from public.feature_requirements\nwhere feature = 'deposits' and setting_key = 'deposits.confirmations';\n",
    '',
  ],
  [
    "another user's movements are in the history",
    WALLET,
    "  join public.ledger_accounts a on a.id = e.account_id and a.owner_id = me\n  join public.ledger_transactions t on t.id = e.transaction_id\n  join public.ledger_transaction_types ty on ty.key = t.type\n  where ty.category <> 'platform'\n    and (p_category",
    "  join public.ledger_accounts a on a.id = e.account_id and a.owner_id is not null\n  join public.ledger_transactions t on t.id = e.transaction_id\n  join public.ledger_transaction_types ty on ty.key = t.type\n  where ty.category <> 'platform'\n    and (p_category",
  ],
  [
    "amounts are shown from the platform's side",
    WALLET,
    '    (-e.amount)::numeric(20, 6)::text,',
    '    e.amount::numeric(20, 6)::text,',
  ],
  [
    'pages overlap',
    WALLET,
    'and (p_before is null or e.id < p_before)',
    'and (p_before is null or e.id <= p_before)',
  ],
  [
    'the oldest comes first',
    WALLET,
    '  order by e.id desc\n  limit p_limit;',
    '  order by e.id\n  limit p_limit;',
  ],
  [
    'corrections count as deposits',
    CLOSE,
    "filter (where m.category = 'deposit')",
    "filter (where m.category in ('deposit', 'correction'))",
  ],
  [
    'visitors may read a wallet',
    WALLET,
    'grant execute on function public.get_my_wallet_history(text, timestamptz, timestamptz, bigint, integer) to authenticated;',
    'grant execute on function public.get_my_wallet_history(text, timestamptz, timestamptz, bigint, integer) to authenticated, anon;',
  ],
  ['a type may have no category', WALLET, '  alter column category set not null,\n', ''],
  [
    'any category is accepted',
    WALLET,
    "    'correction', 'platform'\n  ));",
    "    'correction', 'platform', 'bonus'\n  ));",
  ],
  [
    'the history accepts a page of any size',
    WALLET,
    '  if p_limit is null or p_limit < 1 or p_limit > 1000 then',
    '  if p_limit is null or p_limit < 1 then',
  ],
  [
    'anyone may create a trade',
    TRADES,
    "  perform private.require_permission('trades.manage');\n  if private.trade_action_seen(p_request_id, null, 'create') then",
    "  if private.trade_action_seen(p_request_id, null, 'create') then",
  ],
  [
    'trades open while their settings are empty',
    TRADES,
    "  perform private.require_feature('trades');\n",
    '',
  ],
  [
    'the kill switch does not stop new trades',
    TRADES,
    "  if private.setting_boolean('risk.kill_switch') then",
    '  if false then',
  ],
  [
    'a disabled instrument is accepted',
    TRADES,
    'where key = p_instrument and is_enabled)',
    'where key = p_instrument)',
  ],
  [
    'a trade may exceed the largest size',
    TRADES,
    "    and cap > private.setting_numeric('risk.max_trade_size')",
    '    and false',
  ],
  [
    'one user may take more than the cap',
    TRADES,
    '  if max_amount > new_cap then',
    '  if false then',
  ],
  [
    'two open trades share a code',
    TRADES,
    "  elsif exists (select 1 from public.trades t where t.code = new_code and t.status = 'open') then",
    '  elsif false then',
  ],
  [
    'a repeated request creates a second trade',
    TRADES,
    '  if not found then\n    return false;',
    '  if true then\n    return false;',
  ],
  [
    'the cap drops below what has joined',
    TRADES,
    '    if new_cap < joined then',
    '    if false then',
  ],
  [
    'the stop-loss loosens after joins',
    TRADES,
    '    if participants > 0 and (p_max_loss_percent is null or new_percent > trade.max_loss_percent) then',
    '    if false then',
  ],
  [
    'participants are not told of changes',
    TRADES,
    "  where p.trade_id = p_trade_id and p.status = 'active'\n  on conflict",
    "  where p.trade_id = p_trade_id and p.status = 'active' and false\n  on conflict",
  ],
  [
    'cancelling needs no fresh code',
    TRADES,
    "  perform private.require_permission('trades.manage', true);",
    "  perform private.require_permission('trades.manage');",
  ],
  [
    'an executed trade can be cancelled',
    TRADES,
    "  if trade.status <> 'open' then\n    raise exception 'Only a trade that was not executed",
    "  if trade.status = 'cancelled' then\n    raise exception 'Only a trade that was not executed",
  ],
  [
    'a cancel refunds nobody',
    TRADES,
    "    where trade_id = trade.id and status = 'active'\n    order by id\n    for update",
    "    where trade_id = trade.id and status = 'active' and false\n    order by id\n    for update",
  ],
  [
    'a trade is executed before entry opens',
    TRADES,
    '  if trade.entry_opens_at > pg_catalog.now() then',
    '  if false then',
  ],
  [
    'a finished trade can be edited',
    CLOSE,
    "    if old.status in ('closed', 'cancelled') then",
    '    if false then',
  ],
  [
    'entry can be reopened',
    CLOSE,
    '    if new.entry_closes_at > old.entry_closes_at then',
    '    if false then',
  ],
  [
    'visitors may read the admin list',
    CLOSE,
    'grant execute on function public.admin_list_trades(bigint) to authenticated;',
    'grant execute on function public.admin_list_trades(bigint) to authenticated, anon;',
  ],
  [
    'the balance check runs as the caller, who may not read the ledger',
    LEDGER_OWNER,
    'alter function private.ledger_check_balanced() security definer;',
    'alter function private.ledger_check_balanced() security invoker;',
  ],
  // Task 1.6: joining trades and auto-participation.
  [
    'joins do not lock the trade',
    JOINS,
    'from public.trades where id = p_trade_id for update;',
    'from public.trades where id = p_trade_id;',
  ],
  [
    'joins do not lock the user',
    JOINS,
    '  perform 1 from public.profiles where id = p_user for update;\n',
    '',
  ],
  [
    'joining after entry closes',
    JOINS,
    "  if trade.status <> 'open' or pg_catalog.now() >= trade.entry_closes_at then",
    "  if trade.status <> 'open' then",
  ],
  [
    'joining before entry opens',
    JOINS,
    '  if pg_catalog.now() < trade.entry_opens_at then',
    '  if false then',
  ],
  [
    'the weekly quota is not checked',
    JOINS,
    '    if quota is not null and private.quota_used(p_user) >= quota then',
    '    if false then',
  ],
  [
    'a cancelled trade keeps its quota slot',
    CLOSE,
    "    and p.counts_in_quota and p.status in ('active', 'closed');",
    '    and p.counts_in_quota;',
  ],
  [
    'a quota-exempt trade counts',
    JOINS,
    'level, private.join_fee(p_user, level), not trade.quota_exempt, private.quota_week()',
    'level, private.join_fee(p_user, level), true, private.quota_week()',
  ],
  [
    'the trade minimum is not checked',
    JOINS,
    '  if p_amount < trade.min_per_user then',
    '  if false then',
  ],
  [
    'the level cap is ignored',
    JOINS,
    'coalesce(private.level_trade_cap(p_level), t.cap),',
    't.cap,',
  ],
  [
    'what is left of the cap is ignored',
    JOINS,
    "    t.cap - coalesce((select sum(p.amount) from public.trade_participations p\n                      where p.trade_id = t.id and p.status = 'active'), 0),\n",
    '',
  ],
  [
    'the available balance is ignored',
    JOINS,
    "    t.max_per_user,\n    (select a.balance from public.ledger_accounts a where a.id = private.ledger_account('available', p_user))\n",
    '    t.max_per_user\n',
  ],
  [
    'the welcome fee is ignored',
    JOINS,
    "    fee := least(fee, private.setting_numeric('referral.welcome_fee'));\n",
    '',
  ],
  [
    'wrong codes are not counted',
    JOINS,
    '    insert into public.trade_code_attempts (user_id, code)\n    values (p_user, pg_catalog.left(normalized, 32));\n',
    '',
  ],
  [
    'the wrong-code limit is not checked',
    JOINS,
    '  perform private.check_code_attempts(p_user);\n',
    '',
  ],
  [
    'the kill switch does not stop joining',
    JOINS,
    "  if private.setting_boolean('risk.kill_switch') then\n    raise exception 'Joining trades is paused'",
    "  if false then\n    raise exception 'Joining trades is paused'",
  ],
  [
    'the kill switch does not stop auto-participation',
    JOINS,
    "  if exists (select private.missing_settings('trades')) or private.setting_boolean('risk.kill_switch') then",
    "  if exists (select private.missing_settings('trades')) then",
  ],
  [
    'auto-participation runs twice for a trade',
    JOINS,
    '    insert into public.trade_auto_runs (trade_id) values (trade.id);\n',
    '',
  ],
  [
    'auto-participation ignores the chosen instruments',
    JOINS,
    '        and (a.instruments is null or trade.instrument = any (a.instruments))\n',
    '',
  ],
  [
    'auto-participation ignores the queue',
    JOINS,
    '      order by a.enabled_at, a.user_id',
    '      order by a.user_id',
  ],
  [
    'auto-participation ignores the quota',
    JOINS,
    '        if quota is not null and private.quota_used(member.user_id) >= quota then',
    '        if false then',
  ],
  [
    'the terms fixed at joining can change',
    JOINS,
    'create trigger guard_terms before update on public.trade_participations\n  for each row execute function private.guard_participation_terms();\n',
    '',
  ],
  [
    'visitors may join trades',
    JOINS,
    'grant execute on function public.join_trade(text, text, uuid) to authenticated;',
    'grant execute on function public.join_trade(text, text, uuid) to authenticated, anon;',
  ],
  // Task 1.7: closing a trade, distributing the result, corrections and proofs.
  [
    'closing does not lock the trade',
    CLOSE,
    "  select * into trade from public.trades t where t.id = p_trade_id for update;\n  if not found then\n    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';\n  end if;\n  if trade.status <> 'executed' then",
    "  select * into trade from public.trades t where t.id = p_trade_id;\n  if not found then\n    raise exception 'Unknown trade: %', p_trade_id using errcode = 'no_data_found';\n  end if;\n  if trade.status <> 'executed' then",
  ],
  [
    'closing needs no fresh code',
    CLOSE,
    "  perform private.require_permission('trades.manage', true);\n  if private.trade_action_seen(p_request_id, p_trade_id, 'close') then",
    "  perform private.require_permission('trades.manage');\n  if private.trade_action_seen(p_request_id, p_trade_id, 'close') then",
  ],
  [
    'correcting needs no fresh code',
    CLOSE,
    "  perform private.require_permission('trades.manage', true);\n  if private.trade_action_seen(p_request_id, p_trade_id, 'correct') then",
    "  perform private.require_permission('trades.manage');\n  if private.trade_action_seen(p_request_id, p_trade_id, 'correct') then",
  ],
  [
    'a preview for anyone',
    CLOSE,
    "  perform private.require_permission('trades.manage');\n  select * into trade from public.trades t where t.id = p_trade_id;\n",
    '  select * into trade from public.trades t where t.id = p_trade_id;\n',
  ],
  [
    'a loss pays a fee',
    CLOSE,
    'pg_catalog.trunc(b.profit * p_fee_percent / 100, 6) as fee',
    'pg_catalog.trunc((b.profit + b.loss) * p_fee_percent / 100, 6) as fee',
  ],
  [
    'fees are rounded up',
    CLOSE,
    'pg_catalog.trunc(b.profit * p_fee_percent / 100, 6) as fee',
    'pg_catalog.round(b.profit * p_fee_percent / 100, 6) as fee',
  ],
  [
    'losses are rounded up',
    CLOSE,
    'least(p_amount, pg_catalog.trunc(p_amount * -p_result_percent / 100, 6))',
    'least(p_amount, pg_catalog.ceil(p_amount * -p_result_percent / 100 * 1000000) / 1000000)',
  ],
  ['a result below -100% is accepted', CLOSE, '  if percent < -100 then', '  if false then'],
  [
    'a result with five decimals is accepted',
    CLOSE,
    "(\\.[0-9]{1,4})?$' then\n    raise exception 'The result is a percent",
    "(\\.[0-9]{1,5})?$' then\n    raise exception 'The result is a percent",
  ],
  [
    'the fee is not the one fixed at joining',
    CLOSE,
    '      p.amount, p.fee_percent, p_result_percent, r.first_percent, r.second_percent) s',
    '      p.amount, 15, p_result_percent, r.first_percent, r.second_percent) s',
  ],
  [
    'a loss past the max-loss needs no reason',
    CLOSE,
    '  if -percent > trade.max_loss_percent\n    and coalesce(',
    '  if false\n    and coalesce(',
  ],
  [
    'a closed trade can be closed again',
    CLOSE,
    "  if trade.status <> 'executed' then\n    raise exception 'Only an executed trade can be closed",
    "  if trade.status not in ('executed', 'closed') then\n    raise exception 'Only an executed trade can be closed",
  ],
  [
    'participations stay active after closing',
    CLOSE,
    "    update public.trade_participations set status = 'closed' where id = line.participation_id;\n",
    '',
  ],
  [
    'participants are not told of the closing',
    CLOSE,
    "    values (line.user_id, 'trade.closed',",
    "    values (line.user_id, 'trade.closing',",
  ],
  [
    'the closing is not audited under its name',
    CLOSE,
    "  perform private.audit('trade.close', 'trade',",
    "  perform private.audit('trade.closed', 'trade',",
  ],
  [
    'the profit does not come from the trading account',
    CLOSE,
    '      private.entry(trading, line.profit)\n',
    "      private.entry(private.ledger_account('owner_capital'), line.profit)\n",
  ],
  [
    'referral shares are paid while switched off',
    CLOSE,
    "  referral_on := private.setting_boolean('referral.enabled');",
    '  referral_on := true;',
  ],
  [
    'the second generation gets the first generation share',
    CLOSE,
    "private.setting_numeric('ranks.member.gen2_share')",
    "private.setting_numeric('ranks.member.gen1_share')",
  ],
  [
    'referral shares come from the referee',
    CLOSE,
    "    perform private.post_trade_movement('referral_share_first', key || 'first',\n      private.entry(revenue, line.first_amount)",
    "    perform private.post_trade_movement('referral_share_first', key || 'first',\n      private.entry(private.ledger_account('available', line.user_id), line.first_amount)",
  ],
  [
    'a correction compares with the first result, not the latest',
    CLOSE,
    '    where l.participation_id = line.participation_id and l.version = new_version - 1;',
    '    where l.participation_id = line.participation_id and l.version = 0;',
  ],
  [
    'a correction takes more than the balance',
    CLOSE,
    '  taken numeric := least(p_amount, greatest(private.available_balance(p_user), 0));',
    '  taken numeric := p_amount;',
  ],
  [
    'the shortfall is not recorded',
    CLOSE,
    '      short_user, short_first, short_second\n    );',
    '      0, short_first, short_second\n    );',
  ],
  [
    'corrections are left out of the wallet totals',
    CLOSE,
    "        when 'trade_result_correction' then 'trade_result'",
    "        when 'no_such_type' then 'trade_result'",
  ],
  [
    'a closed trade frees its quota slot',
    CLOSE,
    "    and p.counts_in_quota and p.status in ('active', 'closed');",
    "    and p.counts_in_quota and p.status = 'active';",
  ],
  [
    'result lines can be edited',
    CLOSE,
    'create trigger guard before update or delete on public.trade_settlement_lines\n  for each row execute function private.guard_trade_history();\n',
    '',
  ],
  [
    "a proof from another trade's folder",
    CLOSE,
    "    or p_object_path !~ ('^' || p_trade_id::text || '/",
    "    or p_object_path !~ ('^[0-9]+' || '/",
  ],
  [
    'a proof that was never uploaded',
    CLOSE,
    "  if not exists (select 1 from storage.objects o where o.bucket_id = 'trade-proofs' and o.name = p_object_path) then",
    '  if false then',
  ],
  [
    'anyone may upload a proof',
    CLOSE,
    "  with check (bucket_id = 'trade-proofs' and (select public.i_have_permission('trades.manage')));",
    "  with check (bucket_id = 'trade-proofs');",
  ],
  [
    'visitors may ask for permissions',
    CLOSE,
    'grant execute on function public.i_have_permission(text) to authenticated;',
    'grant execute on function public.i_have_permission(text) to authenticated, anon;',
  ],
  [
    'withdrawals need no approved identity',
    WITHDRAW,
    '  if not private.kyc_approved(me) then',
    '  if false then',
  ],
  [
    'an identity in review counts as approved',
    WITHDRAW,
    "k.status = 'approved'",
    "k.status in ('approved', 'in_review')",
  ],
  [
    'a withdrawal needs no fresh code',
    WITHDRAW,
    '  me uuid := private.require_fresh_code();\n  seen public.withdrawals;',
    '  me uuid := private.require_user();\n  seen public.withdrawals;',
  ],
  [
    'an address needs no fresh code',
    WITHDRAW,
    '  me uuid := private.require_fresh_code();\n  address text;',
    '  me uuid := private.require_user();\n  address text;',
  ],
  [
    'an old two-factor code is fresh enough',
    WITHDRAW,
    '    or age is null or age < -60 or age > private.totp_validity_seconds()\n',
    '    or age is null\n',
  ],
  [
    'a password session is enough',
    WITHDRAW,
    "  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'\n    or age",
    '  if age',
  ],
  [
    'addresses keep their case',
    WITHDRAW,
    '  address text := pg_catalog.lower(pg_catalog.btrim(p_address));',
    '  address text := pg_catalog.btrim(p_address);',
  ],
  [
    'the zero address is accepted',
    WITHDRAW,
    "  if address = '0x0000000000000000000000000000000000000000' then",
    '  if false then',
  ],
  [
    'the USDT contract is accepted',
    WITHDRAW,
    "  if address = '0x55d398326f99059ff775485246999027b3197955' then",
    '  if false then',
  ],
  [
    'blocked addresses are accepted',
    SENDING,
    '  if exists (select 1 from public.blocked_withdrawal_addresses b where b.address = p_address) then',
    '  if false then',
  ],
  [
    'deposit addresses are accepted',
    SENDING,
    '  if exists (select 1 from public.deposit_addresses d where d.address = p_address) then',
    '  if false then',
  ],
  ['no hourly limit on requests', WITHDRAW, '  if made >= allowed then', '  if false then'],
  [
    'the hourly limit ignores address requests',
    WITHDRAW,
    '    + (select count(*) from public.withdrawal_addresses a where a.user_id = p_user and a.created_at > since)\n',
    '',
  ],
  [
    'two address requests at once',
    WITHDRAW,
    "  if exists (select 1 from public.withdrawal_addresses a\n             where a.user_id = me and a.status in ('awaiting_email', 'pending_review')) then",
    '  if false then',
  ],
  [
    'the current address can be requested again',
    WITHDRAW,
    '  if current_address = address then',
    '  if false then',
  ],
  [
    'a locked address can be changed',
    WITHDRAW,
    'c.user_id = me and c.address_locked) then',
    'c.user_id = me and false) then',
  ],
  [
    'an address request id is not idempotent',
    WITHDRAW,
    '  select * into seen from public.withdrawal_addresses a where a.request_id = p_request_id;\n  if found then',
    '  select * into seen from public.withdrawal_addresses a where a.request_id = p_request_id;\n  if false then',
  ],
  [
    'another user can reuse an address request id',
    WITHDRAW,
    '  select * into seen from public.withdrawal_addresses a where a.request_id = p_request_id;\n  if found then\n    if seen.user_id <> me then',
    '  select * into seen from public.withdrawal_addresses a where a.request_id = p_request_id;\n  if found then\n    if false then',
  ],
  [
    'a change is not marked as one',
    WITHDRAW,
    '  values (me, address, current_address is not null, p_request_id)',
    '  values (me, address, false, p_request_id)',
  ],
  ['no freeze after a change', WITHDRAW, 'then pg_catalog.now() + freeze_for end', 'then null end'],
  [
    'a first address is frozen too',
    WITHDRAW,
    'case when p_approve and request.is_change then',
    'case when p_approve then',
  ],
  [
    'approving keeps the old address',
    WITHDRAW,
    "    update public.withdrawal_addresses set status = 'replaced'\n    where user_id = request.user_id and status = 'approved';\n",
    '',
  ],
  [
    'approving an address needs no fresh code',
    WITHDRAW,
    "  perform private.require_permission('withdrawals.manage', coalesce(p_approve, false));",
    "  perform private.require_permission('withdrawals.manage', false);",
  ],
  [
    'anyone signed in can review addresses',
    WITHDRAW,
    "  perform private.require_permission('withdrawals.manage', coalesce(p_approve, false));",
    '  perform private.require_user();',
  ],
  [
    'rejecting needs no reason',
    WITHDRAW,
    '  if not p_approve and coalesce(pg_catalog.char_length(pg_catalog.btrim(p_reason)), 0) < 3 then',
    '  if false then',
  ],
  [
    'a review is repeated',
    WITHDRAW,
    '  if exists (select 1 from public.withdrawal_addresses a where a.review_request_id = p_request_id) then\n    return;\n  end if;\n',
    '',
  ],
  [
    'the review is not audited as such',
    WITHDRAW,
    "    case when p_approve then 'withdrawal_address.approve' else",
    "    case when p_approve then 'withdrawal_address.approved' else",
  ],
  [
    'the user is not told about the review',
    WITHDRAW,
    "case when p_approve then 'withdrawal.address_approved' else",
    "case when p_approve then 'withdrawal.address_ok' else",
  ],
  [
    'below the minimum is accepted',
    WITHDRAW,
    "  if value < private.setting_numeric('withdrawals.min_amount') then",
    '  if false then',
  ],
  ['more than the balance is accepted', WITHDRAW, '  if value > available then', '  if false then'],
  [
    'no daily count',
    WITHDRAW,
    '  if limits.count_limit is not null and today.requests + 1 > limits.count_limit then',
    '  if false then',
  ],
  [
    'no daily amount',
    WITHDRAW,
    '  if limits.amount_limit is not null and today.amount + value > limits.amount_limit then',
    '  if false then',
  ],
  [
    'cancelled withdrawals count today',
    WITHDRAW,
    "w.created_at >= day_start and w.status not in ('cancelled', 'rejected');",
    'w.created_at >= day_start;',
  ],
  [
    "the user's own limit is ignored",
    WITHDRAW,
    '  amount_limit := controls.daily_amount_limit;',
    '  amount_limit := null;',
  ],
  [
    'the global pause is ignored',
    WITHDRAW,
    "  if private.setting_boolean('withdrawals.paused') then",
    '  if false then',
  ],
  [
    'a paused user can withdraw',
    WITHDRAW,
    'c.user_id = me and c.paused) then',
    'c.user_id = me and false) then',
  ],
  [
    'a frozen address can be used',
    WITHDRAW,
    '  if target.frozen_until > pg_catalog.now() then',
    '  if false then',
  ],
  [
    'an address blocked later still receives',
    WITHDRAW,
    '  perform private.check_address_allowed(target.address);\n',
    '',
  ],
  [
    'the fee is rounded, not cut',
    WITHDRAW,
    '  select pg_catalog.trunc(p_amount * p_percent / 100, 6);',
    '  select pg_catalog.round(p_amount * p_percent / 100, 6);',
  ],
  [
    'a withdrawal request id is not idempotent',
    WITHDRAW,
    '  select * into seen from public.withdrawals w where w.request_id = p_request_id;\n  if found then',
    '  select * into seen from public.withdrawals w where w.request_id = p_request_id;\n  if false then',
  ],
  [
    'a wrong code is not counted',
    WITHDRAW,
    '    update public.email_challenges set attempts = attempts + 1 where id = challenge.id;\n',
    '',
  ],
  [
    'any code is right',
    WITHDRAW,
    '    or private.email_code_hash(p_purpose, p_target_id, p_code) <> challenge.code_hash\n',
    '',
  ],
  [
    'an expired code still works',
    WITHDRAW,
    '  if challenge.expires_at <= pg_catalog.now() or challenge.attempts >= allowed then',
    '  if challenge.attempts >= allowed then',
  ],
  [
    'wrong codes never end a request',
    WITHDRAW,
    '    if challenge.attempts + 1 >= allowed then',
    '    if false then',
  ],
  [
    'anyone can confirm a request',
    WITHDRAW,
    '  where c.purpose = p_purpose and c.target_id = p_target_id and c.user_id = me\n',
    '  where c.purpose = p_purpose and c.target_id = p_target_id\n',
  ],
  [
    'a confirmed withdrawal is not announced',
    WITHDRAW,
    "  values (me, 'withdrawal.requested',",
    "  values (me, 'withdrawal.asked',",
  ],
  [
    'cancelling does not give back to available',
    WITHDRAW,
    "pg_catalog.jsonb_build_object('account', private.ledger_account('pending_withdrawal', p_withdrawal.user_id),",
    "pg_catalog.jsonb_build_object('account', private.ledger_account('in_trades', p_withdrawal.user_id),",
  ],
  [
    'cancelling gives back twice',
    WITHDRAW,
    "  if w.status = 'cancelled' then\n    return;\n  end if;\n  if w.status not in ('awaiting_email', 'pending') then",
    "  if w.status not in ('awaiting_email', 'pending', 'cancelled') then",
  ],
  [
    'anyone can cancel a withdrawal',
    WITHDRAW,
    'where x.id = p_withdrawal_id and x.user_id = me for update;',
    'where x.id = p_withdrawal_id for update;',
  ],
  [
    'anyone can cancel an address request',
    WITHDRAW,
    'where a.id = p_address_id and a.user_id = me for update;',
    'where a.id = p_address_id for update;',
  ],
  [
    'the minute job gives nothing back',
    WITHDRAW,
    "    perform private.end_withdrawal(w, 'cancelled', 'The email code expired');\n    ended := ended + 1;",
    '    ended := ended + 1;',
  ],
  [
    'expired address requests stay open',
    WITHDRAW,
    "  update public.withdrawal_addresses a set status = 'cancelled'\n  from public.email_challenges c",
    '  update public.withdrawal_addresses a set status = a.status\n  from public.email_challenges c',
  ],
  [
    'withdrawals can be deleted',
    WITHDRAW,
    'create trigger guard before update or delete on public.withdrawals\n',
    'create trigger guard before update on public.withdrawals\n',
  ],
  [
    'the terms of a withdrawal can change',
    SENDING,
    "  if tg_table_name = 'withdrawals' then\n    if (new.id,",
    "  if tg_table_name = 'withdrawals' then\n    if false and (new.id,",
  ],
  [
    'a withdrawal can move anywhere',
    SENDING,
    "      or (old.status = 'broadcast' and new.status in ('sent', 'approved'))\n    ) then",
    '      or true\n    ) then',
  ],
  [
    'an address can change',
    SENDING,
    '    if (new.id, new.user_id, new.address, new.is_change',
    '    if false and (new.id, new.user_id, new.address, new.is_change',
  ],
  [
    'an email code can change',
    SENDING,
    '    if (new.id, new.user_id, new.purpose, new.target_id, new.code_hash',
    '    if false and (new.id, new.user_id, new.purpose, new.target_id, new.code_hash',
  ],
  [
    'withdrawals are readable through the API',
    WITHDRAW,
    'alter table public.withdrawals enable row level security;',
    'alter table public.withdrawals enable row level security;\ngrant select on public.withdrawals to authenticated;',
  ],
  [
    "the admin's controls are not audited when set",
    WITHDRAW,
    'create trigger audit after insert or update or delete on public.withdrawal_user_controls\n',
    'create trigger audit after update or delete on public.withdrawal_user_controls\n',
  ],
  [
    'deposits open without the email code values',
    WITHDRAW,
    "  ('deposits', 'withdrawals.email_code_ttl'),\n",
    '',
  ],
  [
    'a different daily count is stored',
    WITHDRAW,
    "('withdrawals.daily_count_limit', '\"3\"'",
    "('withdrawals.daily_count_limit', '\"4\"'",
  ],
  [
    'approving needs no fresh code',
    SENDING,
    "  perform private.require_permission('withdrawals.manage', true);\n  if p_approve is null then",
    "  perform private.require_permission('withdrawals.manage', false);\n  if p_approve is null then",
  ],
  [
    'a rejection needs no reason',
    SENDING,
    '  if not p_approve and coalesce(pg_catalog.char_length(reason), 0) < 3 then',
    '  if false then',
  ],
  [
    'the same review runs twice',
    SENDING,
    '  if private.withdrawal_request_seen(p_request_id) then\n    return 0;\n  end if;\n  if not p_approve',
    '  if not p_approve',
  ],
  [
    'anything can be approved',
    SENDING,
    "      if w.status <> 'pending' then",
    '      if false then',
  ],
  [
    'a blocked address is approved',
    SENDING,
    '      -- What was true at the request must still be true now.\n      perform private.check_address_allowed(w.address);\n',
    '',
  ],
  [
    'a paused user is approved',
    SENDING,
    'where c.user_id = w.user_id and c.paused) then',
    'where c.user_id = w.user_id and c.paused and false) then',
  ],
  [
    'an identity no longer approved is approved',
    SENDING,
    '      if not private.kyc_approved(w.user_id) then',
    '      if false then',
  ],
  [
    'anything can be rejected',
    SENDING,
    "      if w.status not in ('pending', 'approved') then",
    '      if false then',
  ],
  [
    'the approver is not kept',
    SENDING,
    "set status = 'approved', approved_at = pg_catalog.now(), approved_by = auth.uid()",
    "set status = 'approved', approved_at = pg_catalog.now(), approved_by = null",
  ],
  [
    'the user is not told of a decision',
    SENDING,
    '    insert into public.notification_outbox (user_id, event, payload, dedupe_key)\n    values (w.user_id,\n      case when p_approve',
    '    perform (w.user_id,\n      case when p_approve',
  ],
  [
    'decisions are not audited',
    SENDING,
    "    perform private.audit(\n      case when p_approve then 'withdrawal.approve'",
    "    perform pg_catalog.concat(\n      case when p_approve then 'withdrawal.approve'",
  ],
  [
    'an approval can be rewritten',
    SENDING,
    '    if old.approved_at is not null\n      and',
    '    if false\n      and',
  ],
  [
    'a batch takes what is not approved',
    SENDING,
    "    if w.status <> 'approved' then\n      raise exception 'Withdrawal % is %, not approved'",
    "    if false then\n      raise exception 'Withdrawal % is %, not approved'",
  ],
  [
    'the batch file sends the gross amount',
    SENDING,
    'w.address, w.net::text);',
    'w.address, w.amount::text);',
  ],
  [
    'the same batch request makes a second batch',
    SENDING,
    'where b.request_id = p_request_id;\n  if found then\n    return seen_id;',
    'where b.request_id = p_request_id;\n  if false then\n    return seen_id;',
  ],
  [
    'a batch or a history line can change',
    SENDING,
    "    raise exception '% is never changed', tg_table_name using errcode = 'restrict_violation';",
    '    null;',
  ],
  [
    'the history can be deleted',
    SENDING,
    'create trigger guard before update or delete on public.withdrawal_actions',
    'create trigger guard before update on public.withdrawal_actions',
  ],
  [
    'cancelling a batch takes back what has a TxID',
    SENDING,
    "where x.batch_id = p_batch_id and x.status = 'in_batch' order by x.id for update",
    "where x.batch_id = p_batch_id and x.status in ('in_batch', 'broadcast') order by x.id for update",
  ],
  [
    'a batch is cancelled without a reason',
    SENDING,
    '    return 0;\n  end if;\n  if coalesce(pg_catalog.char_length(reason), 0) < 3 then',
    '    return 0;\n  end if;\n  if false then',
  ],
  [
    'a malformed TxID is accepted',
    SENDING,
    "    if tx is null or tx !~ '^0x[0-9a-f]{64}$' then",
    '    if tx is null then',
  ],
  [
    'one TxID pays two withdrawals',
    SENDING,
    '    if exists (select 1 from public.withdrawals x where x.tx_hash = tx and x.id <> w.id) then',
    '    if false then',
  ],
  [
    'one file gives a TxID twice',
    SENDING,
    '  if (select count(distinct x) from pg_catalog.unnest(hashes) as x) <> pg_catalog.cardinality(hashes) then',
    '  if false then',
  ],
  [
    'a TxID is taken in any state',
    SENDING,
    "    if not (w.status in ('approved', 'in_batch') or (w.status = 'broadcast' and w.problem is not null)) then",
    '    if false then',
  ],
  [
    'a TxID without a problem is replaced',
    SENDING,
    "or (w.status = 'broadcast' and w.problem is not null)) then",
    "or (w.status = 'broadcast')) then",
  ],
  [
    'a new TxID keeps the old problem',
    SENDING,
    "    set status = 'broadcast', tx_hash = tx, broadcast_at = pg_catalog.now(),\n      problem = null, problem_detail = null, problem_at = null",
    "    set status = 'broadcast', tx_hash = tx, broadcast_at = pg_catalog.now()",
  ],
  [
    'TxIDs are not audited',
    SENDING,
    "    perform private.audit('withdrawal.txid',",
    "    perform pg_catalog.concat('withdrawal.txid',",
  ],
  [
    'a withdrawal without a problem is returned',
    SENDING,
    "  if w.status <> 'broadcast' or coalesce(w.problem, '') not in ('failed', 'not_seen') then",
    "  if w.status <> 'broadcast' then",
  ],
  [
    'a mismatched payment is returned',
    SENDING,
    "coalesce(w.problem, '') not in ('failed', 'not_seen') then",
    "coalesce(w.problem, '') not in ('failed', 'not_seen', 'mismatch') then",
  ],
  [
    'a returned withdrawal keeps its TxID',
    SENDING,
    "  set status = 'approved', batch_id = null, tx_hash = null, broadcast_at = null,",
    "  set status = 'approved', batch_id = null,",
  ],
  [
    'a failed TxID is still checked',
    SENDING,
    "  where w.status = 'broadcast' and (w.problem is null or w.problem = 'not_seen')",
    "  where w.status = 'broadcast'",
  ],
  [
    'a report for another TxID counts',
    SENDING,
    "  if w.status <> 'broadcast' or w.tx_hash is distinct from pg_catalog.lower(p_tx_hash) then",
    "  if w.status <> 'broadcast' then",
  ],
  [
    'a failed TxID is booked later',
    SENDING,
    "  if w.problem in ('failed', 'mismatch') then\n    return w.problem;",
    '  if false then\n    return w.problem;',
  ],
  [
    'a TxID is flagged as not seen at once',
    SENDING,
    'w.broadcast_at <= pg_catalog.now() - not_seen_after',
    'w.broadcast_at <= pg_catalog.now()',
  ],
  [
    'admins are not alerted',
    SENDING,
    "  where rp.permission_key = 'withdrawals.manage'",
    "  where rp.permission_key = 'withdrawals.manage' and false",
  ],
  [
    'what was found is not kept',
    SENDING,
    'set problem = p_outcome, problem_detail = detail,',
    'set problem = p_outcome, problem_detail = null,',
  ],
  [
    'a payment from any address is booked',
    SENDING,
    '  if not exists (select 1 from public.withdrawal_senders s where s.address = pg_catalog.lower(p_from)) then',
    '  if false then',
  ],
  [
    'a payment to any address is booked',
    SENDING,
    '  if pg_catalog.lower(p_to) is distinct from w.address then',
    '  if false then',
  ],
  ['a payment of any amount is booked', SENDING, ' or p_amount::numeric <> w.net then', ' then'],
  ['the fee is not booked', SENDING, '  if w.fee > 0 then', '  if false then'],
  [
    'custody pays the gross amount',
    SENDING,
    "        'amount', w.net::text),\n      pg_catalog.jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', (-w.net)::text)",
    "        'amount', w.amount::text),\n      pg_catalog.jsonb_build_object('account', private.ledger_account('custody:self'), 'amount', (-w.amount)::text)",
  ],
  [
    'the fee goes back to custody',
    SENDING,
    "private.ledger_account('platform_revenue'), 'amount', (-w.fee)::text)",
    "private.ledger_account('custody:self'), 'amount', (-w.fee)::text)",
  ],
  [
    'the user is not told it was sent',
    SENDING,
    "  values (w.user_id, 'withdrawal.sent',",
    "  values (w.user_id, 'withdrawal.done',",
  ],
  [
    'the user sees a TxID before it is checked',
    SENDING,
    "    case when w.status = 'sent' then w.tx_hash end",
    '    w.tx_hash',
  ],
  ['an unknown withdrawal is skipped', SENDING, '  if locked <> wanted then', '  if false then'],
  [
    'the same withdrawal twice is accepted',
    SENDING,
    '  if distinct_ids <> wanted or pg_catalog.array_position(p_ids, null) is not null then',
    '  if false then',
  ],
  [
    'an empty choice is accepted',
    SENDING,
    '  if p_ids is null or wanted = 0 then',
    '  if p_ids is null then',
  ],
  [
    'users may report TxIDs',
    SENDING,
    'grant execute on function public.watcher_withdrawal_checks() to service_role;',
    'grant execute on function public.watcher_withdrawal_checks() to service_role, authenticated;',
  ],
  [
    "a user's address becomes a sender",
    SENDING,
    "  if exists (select 1 from public.withdrawal_addresses a where a.address = sender and a.status = 'approved')\n    or exists",
    '  if false\n    or exists',
  ],
  [
    'a sender is added without a fresh code',
    SENDING,
    "  perform private.require_permission('withdrawals.manage', true);\n  sender := ",
    "  perform private.require_permission('withdrawals.manage', false);\n  sender := ",
  ],
  [
    'users may withdraw to a sending address',
    SENDING,
    '  if exists (select 1 from public.withdrawal_senders s where s.address = p_address) then',
    '  if false then',
  ],
  [
    'an address is blocked without a reason',
    SENDING,
    '  blocked := private.parse_address(p_address);\n  if coalesce(',
    '  blocked := private.parse_address(p_address);\n  if false and coalesce(',
  ],
  [
    'a daily count of zero is accepted',
    SENDING,
    '  if p_daily_count_limit is not null and p_daily_count_limit < 1 then',
    '  if false then',
  ],
  [
    'users may read address requests',
    SENDING,
    "  perform private.require_permission('withdrawals.manage');\n  return query\n  select a.id, a.user_id",
    '  return query\n  select a.id, a.user_id',
  ],
  [
    'users may read a batch file',
    SENDING,
    "  perform private.require_permission('withdrawals.manage');\n  select b.csv",
    '  select b.csv',
  ],
  [
    'the open list shows finished withdrawals',
    SENDING,
    "    then w.status in ('pending', 'approved', 'in_batch', 'broadcast')",
    '    then true',
  ],
  [
    'the daily submissions start at four',
    KYC,
    "('kyc.daily_submissions', '\"3\"', pg_catalog.now(),",
    "('kyc.daily_submissions', '\"4\"', pg_catalog.now(),",
  ],
  [
    'the ID number hash has no key',
    KYC,
    "pg_catalog.convert_to(p.pepper || ':' || p_normalized, 'UTF8')",
    "pg_catalog.convert_to(p_normalized, 'UTF8')",
  ],
  ['an ID number keeps its dashes', KYC, "'[\\s-]', '', 'g')", "'\\s', '', 'g')"],
  [
    'an ID number is not capitalized',
    KYC,
    "pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_value, ''), '[\\s-]', '', 'g'))",
    "pg_catalog.regexp_replace(coalesce(p_value, ''), '[\\s-]', '', 'g')",
  ],
  [
    'a short ID number is accepted',
    KYC,
    "if value !~ '^[A-Z0-9]{4,30}$' then",
    "if value !~ '^[A-Z0-9]{1,30}$' then",
  ],
  [
    'a long ID number is accepted',
    KYC,
    "if value !~ '^[A-Z0-9]{4,30}$' then",
    "if value !~ '^[A-Z0-9]{4,31}$' then",
  ],
  [
    'the last four are the first four',
    KYC,
    'pg_catalog.right(typed_number, 4)',
    'pg_catalog.left(typed_number, 4)',
  ],
  [
    'the name keeps its extra spaces',
    KYC,
    "pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_full_name, '')), '\\s+', ' ', 'g')",
    "coalesce(p_full_name, '')",
  ],
  ['a control character in a name is accepted', KYC, " or clean_name ~ '[[:cntrl:]]'", ''],
  [
    'any kind of document is accepted',
    KYC,
    "if p_document_type is null or p_document_type not in ('passport', 'national_id', 'driving_licence') then",
    'if p_document_type is null then',
  ],
  [
    'a birth date in the future is accepted',
    KYC,
    "\n    or p_birth_date >= (pg_catalog.now() at time zone 'UTC')::date",
    '',
  ],
  [
    'a birth date before 1900 is accepted',
    KYC,
    "p_birth_date < date '1900-01-01'",
    "p_birth_date < date '1800-01-01'",
  ],
  [
    'a lowercase country is accepted',
    KYC,
    "p_country !~ '^[A-Z]{2}$'",
    "p_country !~ '^[A-Za-z]{2}$'",
  ],
  [
    'a submission needs no request id',
    KYC,
    "  if p_request_id is null then\n    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';\n  end if;\n  select * into seen from public.kyc_submissions",
    '  select * into seen from public.kyc_submissions',
  ],
  [
    "another user's request id returns their submission",
    KYC,
    '    if seen.user_id <> me then',
    '    if false then',
  ],
  [
    'a second submission while one is in review',
    KYC,
    "if current_status = 'in_review' then",
    'if false then',
  ],
  [
    'a new submission after an approval',
    KYC,
    "if current_status = 'approved' then",
    'if false then',
  ],
  [
    'no daily limit on submissions',
    KYC,
    "if private.kyc_submissions_today(me) >= private.setting_numeric('kyc.daily_submissions') then",
    'if false then',
  ],
  [
    'the day is the last 24 hours',
    KYC,
    "s.created_at >= pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC')",
    "s.created_at > pg_catalog.now() - interval '1 day'",
  ],
  [
    'the files are not checked',
    KYC,
    "  if not ('front' = any (kinds)) or not ('selfie' = any (kinds))\n    or (p_document_type <> 'passport' and not ('back' = any (kinds)))\n  then",
    '  if false then',
  ],
  [
    'an ID card needs no back',
    KYC,
    "\n    or (p_document_type <> 'passport' and not ('back' = any (kinds)))",
    '',
  ],
  ['a selfie is optional', KYC, " or not ('selfie' = any (kinds))", ''],
  [
    'a passport may have a back',
    KYC,
    "      or (file.kind = 'back' and p_document_type = 'passport')\n",
    '',
  ],
  ['a selfie may be a PDF', KYC, "      or (file.kind = 'selfie' and file.name ~ '\\.pdf$')\n", ''],
  [
    'two files of one kind are accepted',
    KYC,
    '    if file.kind = any (kinds)\n      or',
    '    if false\n      or',
  ],
  [
    'a folder is sent twice',
    KYC,
    'if exists (select 1 from public.kyc_submissions s where s.folder = p_folder) then',
    'if false then',
  ],
  [
    "another user's files count",
    KYC,
    'pg_catalog.left(o.name, pg_catalog.char_length(prefix)) = prefix\n  loop',
    "pg_catalog.split_part(o.name, '/', 2) = p_folder::text\n  loop",
  ],
  [
    'the files are not recorded',
    KYC,
    "where o.bucket_id = 'kyc-documents' and pg_catalog.left(o.name, pg_catalog.char_length(prefix)) = prefix;\n  update public.kyc_status",
    'where false;\n  update public.kyc_status',
  ],
  [
    'a submission leaves the user unverified',
    KYC,
    "set status = 'in_review', submission_id = new_id, reason = null",
    'set submission_id = new_id, reason = null',
  ],
  [
    "a user uploads into another user's folder",
    KYC,
    "or p_name !~ ('^' || me::text || '/",
    "or p_name !~ ('^' || '[0-9a-f-]{36}' || '/",
  ],
  [
    'a selfie may be uploaded as a PDF',
    KYC,
    "/selfie\\.(png|jpg|jpeg|webp)$')",
    "/selfie\\.(png|jpg|jpeg|webp|pdf)$')",
  ],
  [
    'uploads while a submission waits',
    KYC,
    "k.status in ('in_review', 'approved'))\n  then",
    "k.status in ('approved'))\n  then",
  ],
  [
    'uploads after an approval',
    KYC,
    "k.status in ('in_review', 'approved'))\n  then",
    "k.status in ('in_review'))\n  then",
  ],
  [
    'uploads have no daily limit',
    KYC,
    ") < 6 * private.setting_numeric('kyc.daily_submissions');",
    ") < 600 * private.setting_numeric('kyc.daily_submissions');",
  ],
  ['old uploads count', KYC, "\n      and o.created_at > pg_catalog.now() - interval '1 day'", ''],
  [
    "every user's uploads count",
    KYC,
    "\n      and pg_catalog.split_part(o.name, '/', 1) = me::text",
    '',
  ],
  [
    'anyone signed out uploads',
    KYC,
    '  if me is null\n    or p_name is null',
    '  if p_name is null',
  ],
  [
    'the admin opens a file without asking',
    KYC,
    "select private.has_permission('kyc.review')\n    and exists (",
    "select private.has_permission('kyc.review')\n    and true or exists (",
  ],
  [
    'users open files',
    KYC,
    "select private.has_permission('kyc.review')\n    and exists (",
    'select true\n    and exists (',
  ],
  ["another person's asking counts", KYC, '\n        and v.viewer = auth.uid()', ''],
  ['a link is signed long after asking', KYC, "interval '1 minute'", "interval '1 hour'"],
  [
    'files are uploaded unchecked',
    KYC,
    "with check (bucket_id = 'kyc-documents' and public.kyc_can_upload(name));",
    "with check (bucket_id = 'kyc-documents');",
  ],
  [
    'files are opened unchecked',
    KYC,
    "using (bucket_id = 'kyc-documents' and public.kyc_can_open(name));",
    "using (bucket_id = 'kyc-documents');",
  ],
  [
    'a file may be replaced',
    KYC,
    'create policy kyc_documents_open on storage.objects for select to authenticated',
    'create policy kyc_documents_replace on storage.objects for update to authenticated using (true);\ncreate policy kyc_documents_open on storage.objects for select to authenticated',
  ],
  [
    'the documents bucket is public',
    KYC,
    "values ('kyc-documents', 'kyc-documents', false, 10485760,",
    "values ('kyc-documents', 'kyc-documents', true, 10485760,",
  ],
  [
    'users list submissions',
    KYC,
    "  perform private.require_permission('kyc.review');\n  if p_status is null",
    '  if p_status is null',
  ],
  [
    'users open a file',
    KYC,
    "  perform private.require_permission('kyc.review');\n  select * into d",
    '  select * into d',
  ],
  [
    'an opening is not recorded',
    KYC,
    '  insert into public.kyc_document_views (document_id, viewer) values (d.id, auth.uid());\n',
    '',
  ],
  [
    'an opening is not audited',
    KYC,
    "  perform private.audit('kyc.open_document', 'kyc_submission', d.submission_id::text, null,\n    pg_catalog.jsonb_build_object('document_id', d.id, 'kind', d.kind), null);\n",
    '',
  ],
  [
    'the same number on the same account is flagged',
    KYC,
    'where o.id_number_hash = s.id_number_hash and o.user_id <> s.user_id),',
    'where o.id_number_hash = s.id_number_hash),',
  ],
  [
    'submissions in review are listed newest first',
    KYC,
    "order by case when p_status = 'in_review' then s.id else -s.id end",
    'order by -s.id',
  ],
  [
    'approving needs no fresh code',
    KYC,
    "perform private.require_permission('kyc.review', coalesce(p_approve, false));",
    "perform private.require_permission('kyc.review', false);",
  ],
  [
    'users decide on submissions',
    KYC,
    "perform private.require_permission('kyc.review', coalesce(p_approve, false));",
    'perform 1;',
  ],
  [
    'a rejection needs no reason',
    KYC,
    'if not p_approve and coalesce(pg_catalog.char_length(why), 0) < 3 then',
    'if false then',
  ],
  ['a decision is not final', KYC, "  if s.status <> 'in_review' then", '  if false then'],
  [
    'a decision repeats for the same request',
    KYC,
    'x.review_request_id = p_request_id;\n  if found then\n    return s.status;\n  end if;',
    'x.review_request_id = p_request_id;',
  ],
  [
    "a decision leaves the user's status",
    KYC,
    'set status = changed.status, submission_id = changed.id,',
    'set submission_id = changed.id,',
  ],
  [
    'the rejection reason is hidden from the user',
    KYC,
    'reason = case when p_approve then null else why end',
    'reason = null',
  ],
  [
    'the user is not told of a decision',
    KYC,
    "values (s.user_id, 'kyc.' || changed.status,",
    "values (s.user_id, 'kyc.decided',",
  ],
  [
    'the user is not told the reason',
    KYC,
    "case when p_approve then '{}'::jsonb else pg_catalog.jsonb_build_object('reason', why) end",
    "'{}'::jsonb",
  ],
  [
    'a decision is not audited',
    KYC,
    "perform private.audit('kyc.' || case when p_approve then 'approve' else 'reject' end,",
    "perform private.audit('kyc.decide',",
  ],
  [
    'who decided is not kept',
    KYC,
    'reviewed_by = auth.uid(), review_reason = why',
    'review_reason = why',
  ],
  [
    'revoking needs no fresh code',
    KYC,
    "perform private.require_permission('kyc.review', true);",
    "perform private.require_permission('kyc.review', false);",
  ],
  [
    'revoking needs no reason',
    KYC,
    '  if coalesce(pg_catalog.char_length(why), 0) < 3 then',
    '  if false then',
  ],
  ['a rejection can be revoked', KYC, "  if s.status <> 'approved' then", '  if false then'],
  [
    'a revocation repeats for the same request',
    KYC,
    'x.revoke_request_id = p_request_id;\n  if found then\n    return s.status;\n  end if;',
    'x.revoke_request_id = p_request_id;',
  ],
  [
    'a revocation leaves the user approved',
    KYC,
    "set status = 'revoked', submission_id = s.id, reason = why,",
    'set submission_id = s.id, reason = why,',
  ],
  [
    'the user is not told of a revocation',
    KYC,
    "values (s.user_id, 'kyc.revoked',",
    "values (s.user_id, 'kyc.changed',",
  ],
  [
    'a revocation is not audited',
    KYC,
    "perform private.audit('kyc.revoke',",
    "perform private.audit('kyc.changed',",
  ],
  [
    "a revoked user's withdrawal goes into a batch",
    KYC,
    "if old.status = 'approved' and new.status = 'in_batch' and not private.kyc_approved(new.user_id) then",
    'if false then',
  ],
  [
    'a batch does not check identity',
    KYC,
    'create trigger needs_kyc before update of status on public.withdrawals\n  for each row execute function private.withdrawal_batch_needs_kyc();\n',
    '',
  ],
  [
    'what a user sent can change',
    KYC,
    'new.country, new.id_number_last4, new.id_number_hash, new.created_at)',
    'old.country, old.id_number_last4, old.id_number_hash, old.created_at)',
  ],
  [
    'the name a user sent can change',
    KYC,
    'if (new.id, new.user_id, new.request_id, new.folder, new.document_type, new.full_name, new.birth_date,',
    'if (old.id, old.user_id, old.request_id, old.folder, old.document_type, old.full_name, old.birth_date,',
  ],
  [
    'a rejection can be approved later',
    KYC,
    "(old.status = 'in_review' and new.status in ('approved', 'rejected'))",
    "(old.status in ('in_review', 'rejected') and new.status in ('approved', 'rejected'))",
  ],
  [
    'a finished submission can change',
    KYC,
    "    if old.status in ('rejected', 'revoked') then",
    '    if false then',
  ],
  [
    'identity records can be deleted',
    KYC,
    "  if tg_op in ('DELETE', 'TRUNCATE') then\n    raise exception 'Identity records",
    "  if false then\n    raise exception 'Identity records",
  ],
  [
    'file records can change',
    KYC,
    "  raise exception '% rows never change', tg_table_name using errcode = 'restrict_violation';\n",
    '  return new;\n',
  ],
  [
    'openings can be truncated',
    KYC,
    'create trigger guard_truncate before truncate on public.kyc_document_views\n  for each statement execute function private.guard_kyc_records();\n',
    '',
  ],
  [
    'two submissions in review per user',
    KYC,
    "create unique index kyc_submissions_one_in_review on public.kyc_submissions (user_id) where status = 'in_review';\n",
    '',
  ],
  [
    'two approvals per user',
    KYC,
    "create unique index kyc_submissions_one_approved on public.kyc_submissions (user_id) where status = 'approved';\n",
    '',
  ],
  [
    'the user may send past the daily limit',
    KYC,
    "\n    feature_open and coalesce(k.status, 'unverified') not in ('in_review', 'approved') and used < allowed;",
    "\n    feature_open and coalesce(k.status, 'unverified') not in ('in_review', 'approved');",
  ],
  [
    'the user may send while in review',
    KYC,
    "not in ('in_review', 'approved') and used < allowed;",
    "not in ('approved') and used < allowed;",
  ],
];

const run = (command) => {
  try {
    return { code: 0, output: execSync(command, { encoding: 'utf8', stdio: 'pipe' }) };
  } catch (error) {
    return { code: error.status ?? 1, output: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
};

// Rebuilds the database from the migrations, then runs every database test.
const testDatabase = () => {
  const reset = run('pnpm exec supabase db reset');
  if (reset.code !== 0) return { broken: true, failed: [], output: reset.output };
  const tests = run('pnpm exec supabase test db');
  const failed = [...tests.output.matchAll(/^not ok \d+ - (.*)$/gm)].map((match) => match[1]);
  if (tests.code !== 0) return { broken: false, code: tests.code, failed, output: tests.output };
  // Two sessions at once, which pgTAP cannot do (see the script).
  const concurrency = run('bash supabase/scripts/ledger_concurrency.sh');
  if (concurrency.code !== 0) failed.push('ledger_concurrency.sh');
  return { broken: false, code: concurrency.code, failed, output: concurrency.output };
};

const replaceOnce = (source, find, replace, name) => {
  const count = source.split(find).length - 1;
  if (count !== 1) throw new Error(`"${name}": the piece to replace appears ${count} times`);
  return source.replace(find, () => replace);
};

for (let i = 1; i <= 2; i += 1) {
  const baseline = testDatabase();
  console.log(
    `baseline ${i}: exit ${baseline.code}, failed: ${baseline.failed.join('; ') || 'none'}`,
  );
  if (baseline.broken || baseline.code !== 0) {
    console.log(baseline.output);
    throw new Error('The baseline does not pass; nothing can be learned from mutations.');
  }
}

const lines = ['| Deliberate breakage | Result | Caught by |', '| --- | --- | --- |'];
let survived = 0;
for (const [name, file, find, replace] of mutations) {
  const original = readFileSync(file, 'utf8');
  writeFileSync(file, replaceOnce(original, find, replace, name));
  let result;
  try {
    result = testDatabase();
  } finally {
    writeFileSync(file, original);
  }
  const verdict = result.broken
    ? 'caught (migration fails)'
    : result.code !== 0
      ? 'caught'
      : 'SURVIVED';
  if (verdict === 'SURVIVED') survived += 1;
  const caughtBy = result.broken
    ? (result.output.split('\n').find((l) => /ERROR/.test(l)) ?? '')
    : result.failed.join('; ');
  console.log(`${verdict} | ${name} | ${caughtBy.slice(0, 200)}`);
  lines.push(`| ${name} | ${verdict} | ${caughtBy.replaceAll('|', '/').slice(0, 200)} |`);
}

if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
if (survived > 0) {
  console.log(`${survived} deliberate breakage(s) went unnoticed.`);
  process.exit(1);
}
console.log(`All ${mutations.length} deliberate breakages were caught.`);
