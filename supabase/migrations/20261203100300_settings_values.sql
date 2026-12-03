-- Every configurable value of CLAUDE.md §4 and §4b, and the values the owner approved.
--
-- A value written as null below was never given. It gets no version, and the features
-- that need it stay closed until the owner sets it (owner's decision of 2026-12-03).
-- Percent values are 0 to 100. Durations are ISO 8601 ("P7D" is seven days, "P1M" one
-- calendar month). The same values go to every environment.

create temporary table seed (
  key text,
  category text,
  value_type text,
  unit text,
  min_value numeric,
  max_value numeric,
  allows_unlimited boolean,
  increase_needs_notice boolean,
  description text,
  value jsonb
);

insert into seed values
  -- Deposits
  ('deposits.min_amount', 'deposits', 'decimal', 'usdt', 0, null, false, false,
    'Smallest deposit credited automatically. Smaller ones wait for the admin.', '"10"'),
  ('deposits.gateway_fee', 'deposits', 'decimal', 'percent', 0, 100, false, false,
    'Payment gateway fee on a deposit. The platform pays it; the user is credited in full.', '"0.5"'),
  ('deposits.confirmations', 'deposits', 'integer', 'count', 1, null, false, false,
    'Network confirmations before a deposit is credited.', null),
  ('aml.review_threshold', 'aml', 'decimal', 'usdt', 0, null, false, false,
    'A deposit above this amount waits for review.', null),
  ('aml.blocked_countries', 'aml', 'country_list', null, null, null, false, false,
    'Countries the platform does not serve. From the lawyer. An empty list is a decision too.', null),

  -- Withdrawals
  ('withdrawals.min_amount', 'withdrawals', 'decimal', 'usdt', 0, null, false, false,
    'Smallest withdrawal.', '"5"'),
  ('withdrawals.fee', 'withdrawals', 'decimal', 'percent', 0, 100, false, true,
    'Withdrawal fee, booked to platform revenue.', '"4"'),
  ('withdrawals.daily_amount_limit', 'withdrawals', 'decimal', 'usdt', 0, null, true, false,
    'Most a user may withdraw per UTC day, for every user.', null),
  ('withdrawals.daily_count_limit', 'withdrawals', 'integer', 'count', 0, null, true, false,
    'Most withdrawal requests a user may make per UTC day.', null),
  ('withdrawals.address_change_freeze', 'withdrawals', 'duration', null, null, null, false, false,
    'How long withdrawals stay frozen after the withdrawal address changes.', null),
  ('withdrawals.paused', 'withdrawals', 'boolean', null, null, null, false, false,
    'Pauses every withdrawal request on the platform.', 'false'),
  ('fees.increase_notice', 'fees', 'duration', null, null, null, false, false,
    'Notice users get before a fee goes up. From the lawyer. Until set, no fee can go up.', null),

  -- Platform risk
  ('risk.max_open_exposure', 'risk', 'decimal', 'percent', 0, 100, false, false,
    'Most money in open trades, as a share of all user balances.', null),
  ('risk.max_trade_size', 'risk', 'decimal', 'usdt', 0, null, false, false,
    'Largest total of a single trade.', null),
  ('risk.kill_switch', 'risk', 'boolean', null, null, null, false, false,
    'Stops new trades and auto-participation at once. Withdrawals keep working.', 'false'),
  ('platform.maintenance_mode', 'platform', 'boolean', null, null, null, false, false,
    'Shows a maintenance banner. Sign-in and withdrawals keep working.', 'false'),

  -- Investment levels: a level starts at its min_capital and ends where the next starts.
  ('levels.bronze.min_capital', 'levels', 'decimal', 'usdt', 0, 0, false, false,
    'Bronze starts at zero.', '"0"'),
  ('levels.bronze.weekly_trades', 'levels', 'integer', 'count', 0, null, true, false,
    'Real trades a Bronze user may join per week.', '"5"'),
  ('levels.bronze.performance_fee', 'levels', 'decimal', 'percent', 0, 100, false, true,
    'Bronze performance fee on profit.', '"15"'),
  ('levels.bronze.trade_cap', 'levels', 'decimal', 'usdt', 0, null, true, false,
    'Most a Bronze user may put in one trade.', '"500"'),
  ('levels.silver.min_capital', 'levels', 'decimal', 'usdt', 0, null, false, false,
    'Capital at which Silver starts.', '"500"'),
  ('levels.silver.weekly_trades', 'levels', 'integer', 'count', 0, null, true, false,
    'Real trades a Silver user may join per week.', '"8"'),
  ('levels.silver.performance_fee', 'levels', 'decimal', 'percent', 0, 100, false, true,
    'Silver performance fee on profit.', '"14"'),
  ('levels.silver.trade_cap', 'levels', 'decimal', 'usdt', 0, null, true, false,
    'Most a Silver user may put in one trade.', '"2500"'),
  ('levels.gold.min_capital', 'levels', 'decimal', 'usdt', 0, null, false, false,
    'Capital at which Gold starts.', '"2500"'),
  ('levels.gold.weekly_trades', 'levels', 'integer', 'count', 0, null, true, false,
    'Real trades a Gold user may join per week.', '"12"'),
  ('levels.gold.performance_fee', 'levels', 'decimal', 'percent', 0, 100, false, true,
    'Gold performance fee on profit.', '"13"'),
  ('levels.gold.trade_cap', 'levels', 'decimal', 'usdt', 0, null, true, false,
    'Most a Gold user may put in one trade.', '"10000"'),
  ('levels.platinum.min_capital', 'levels', 'decimal', 'usdt', 0, null, false, false,
    'Capital at which Platinum starts.', '"10000"'),
  ('levels.platinum.weekly_trades', 'levels', 'integer', 'count', 0, null, true, false,
    'Real trades a Platinum user may join per week.', '"20"'),
  ('levels.platinum.performance_fee', 'levels', 'decimal', 'percent', 0, 100, false, true,
    'Platinum performance fee on profit.', '"12"'),
  ('levels.platinum.trade_cap', 'levels', 'decimal', 'usdt', 0, null, true, false,
    'Most a Platinum user may put in one trade.', '"50000"'),
  ('levels.diamond.min_capital', 'levels', 'decimal', 'usdt', 0, null, false, false,
    'Capital at which Diamond starts.', '"50000"'),
  ('levels.diamond.weekly_trades', 'levels', 'integer', 'count', 0, null, true, false,
    'Real trades a Diamond user may join per week.', '"unlimited"'),
  ('levels.diamond.performance_fee', 'levels', 'decimal', 'percent', 0, 100, false, true,
    'Diamond performance fee on profit.', '"10"'),
  ('levels.diamond.trade_cap', 'levels', 'decimal', 'usdt', 0, null, true, false,
    'Most a Diamond user may put in one trade. Unlimited: only the trade''s own limits apply.',
    '"unlimited"'),
  ('levels.capital_average_period', 'levels', 'duration', null, null, null, false, false,
    'Capital is averaged over this period, in UTC days.', '"P7D"'),
  ('levels.downgrade_grace', 'levels', 'duration', null, null, null, false, false,
    'How long capital stays below a level before the user moves down.', '"P14D"'),
  ('levels.downgrade_notice', 'levels', 'duration', null, null, null, false, false,
    'How long before a downgrade the user is told.', null),

  -- Team ranks
  ('ranks.member.direct_active', 'ranks', 'integer', 'count', 0, 0, false, false,
    'Every registered user is a Member.', '"0"'),
  ('ranks.member.gen2_active', 'ranks', 'integer', 'count', 0, 0, false, false,
    'Every registered user is a Member.', '"0"'),
  ('ranks.member.gen1_share', 'ranks', 'decimal', 'percent', 0, 100, false, false,
    'Member share of the platform fee on a direct referee''s profit.', '"10"'),
  ('ranks.member.gen2_share', 'ranks', 'decimal', 'percent', 0, 100, false, false,
    'Member share of the platform fee on a second-generation referee''s profit.', '"5"'),
  ('ranks.ambassador.direct_active', 'ranks', 'integer', 'count', 0, null, false, false,
    'Active direct referees needed for Ambassador.', '"5"'),
  ('ranks.ambassador.gen2_active', 'ranks', 'integer', 'count', 0, null, false, false,
    'Active second-generation referees needed for Ambassador.', '"0"'),
  ('ranks.ambassador.gen1_share', 'ranks', 'decimal', 'percent', 0, 100, false, false,
    'Ambassador share of the platform fee on a direct referee''s profit.', '"15"'),
  ('ranks.ambassador.gen2_share', 'ranks', 'decimal', 'percent', 0, 100, false, false,
    'Ambassador share of the platform fee on a second-generation referee''s profit.', '"5"'),
  ('ranks.gold_ambassador.direct_active', 'ranks', 'integer', 'count', 0, null, false, false,
    'Active direct referees needed for Gold Ambassador.', '"20"'),
  ('ranks.gold_ambassador.gen2_active', 'ranks', 'integer', 'count', 0, null, false, false,
    'Active second-generation referees needed for Gold Ambassador.', '"20"'),
  ('ranks.gold_ambassador.gen1_share', 'ranks', 'decimal', 'percent', 0, 100, false, false,
    'Gold Ambassador share of the platform fee on a direct referee''s profit.', '"20"'),
  ('ranks.gold_ambassador.gen2_share', 'ranks', 'decimal', 'percent', 0, 100, false, false,
    'Gold Ambassador share of the platform fee on a second-generation referee''s profit.', '"7"'),
  ('ranks.partner.direct_active', 'ranks', 'integer', 'count', 0, null, false, false,
    'Active direct referees needed for Partner.', '"50"'),
  ('ranks.partner.gen2_active', 'ranks', 'integer', 'count', 0, null, false, false,
    'Active second-generation referees needed for Partner.', '"100"'),
  ('ranks.partner.gen1_share', 'ranks', 'decimal', 'percent', 0, 100, false, false,
    'Partner share of the platform fee on a direct referee''s profit.', '"25"'),
  ('ranks.partner.gen2_share', 'ranks', 'decimal', 'percent', 0, 100, false, false,
    'Partner share of the platform fee on a second-generation referee''s profit.', '"10"'),
  ('ranks.active_window', 'ranks', 'duration', null, null, null, false, false,
    'A member is active after joining a real trade within this period.', '"P30D"'),
  ('ranks.downgrade_grace', 'ranks', 'duration', null, null, null, false, false,
    'How long a referrer stays below a rank before moving down.', '"P1M"'),

  -- Referral
  ('referral.enabled', 'referral', 'boolean', null, null, null, false, false,
    'Pays referral shares. Off until phase 2 opens it (BUILD_PLAN 1.7).', 'false'),
  ('referral.cookie_lifetime', 'referral', 'duration', null, null, null, false, false,
    'How long a referral link is remembered before signup.', '"P30D"'),
  ('referral.join_reward', 'referral', 'decimal', 'usdt', 0, null, false, false,
    'Reward to the referrer when a referee qualifies. From the marketing budget.', '"5"'),
  ('referral.join_reward_min_trade', 'referral', 'decimal', 'usdt', 0, null, false, false,
    'Smallest first real trade that qualifies a referee.', '"50"'),
  ('referral.join_reward_hold', 'referral', 'duration', null, null, null, false, false,
    'How long the joining reward is held before it can be used.', '"P7D"'),
  ('referral.welcome_fee', 'referral', 'decimal', 'percent', 0, 100, false, true,
    'Performance fee for a new referee during the welcome period, when lower than the level fee.',
    '"10"'),
  ('referral.welcome_period', 'referral', 'duration', null, null, null, false, false,
    'How long the welcome fee lasts after signup.', '"P30D"'),

  -- Marketing and challenges
  ('marketing.monthly_budget', 'marketing', 'decimal', 'usdt', 0, null, false, false,
    'Monthly cap for joining rewards, challenge and competition prizes.', null),
  ('challenges.unverified_reward_window', 'challenges', 'duration', null, null, null, false, false,
    'How long a prize waits for an unverified winner before it is cancelled.', '"P14D"'),

  -- Demo (virtual money, never real)
  ('demo.starting_balance', 'demo', 'decimal', 'usdt', 0, null, false, false,
    'Virtual balance at the start of each demo period. Never real money.', '"10000"'),
  ('demo.reset_period', 'demo', 'duration', null, null, null, false, false,
    'How often the virtual balance resets.', '"P7D"'),
  ('demo.performance_fee', 'demo', 'decimal', 'percent', 0, 100, false, false,
    'Fee applied to mirrored trades in demo, to show real results.', '"15"'),

  -- Rate limits: attempts allowed within a window
  ('security.login_attempts', 'security', 'integer', 'count', 1, null, false, false,
    'Sign-in attempts allowed per window.', null),
  ('security.login_window', 'security', 'duration', null, null, null, false, false,
    'Window for sign-in attempts.', null),
  ('security.otp_attempts', 'security', 'integer', 'count', 1, null, false, false,
    'One-time code attempts allowed per window.', null),
  ('security.otp_window', 'security', 'duration', null, null, null, false, false,
    'Window for one-time code attempts.', null),
  ('security.code_entry_attempts', 'security', 'integer', 'count', 1, null, false, false,
    'Trade code attempts allowed per window.', null),
  ('security.code_entry_window', 'security', 'duration', null, null, null, false, false,
    'Window for trade code attempts.', null),
  ('security.withdrawal_request_attempts', 'security', 'integer', 'count', 1, null, false, false,
    'Withdrawal requests allowed per window.', null),
  ('security.withdrawal_request_window', 'security', 'duration', null, null, null, false, false,
    'Window for withdrawal requests.', null),

  -- Support and legal
  ('support.response_target', 'support', 'duration', null, null, null, false, false,
    'Target time to answer a support ticket.', null),
  ('legal.retention_period', 'legal', 'duration', null, null, null, false, false,
    'How long financial records are kept after an account closes. From the lawyer.', null);

insert into public.settings (
  key, category, value_type, unit, min_value, max_value, allows_unlimited,
  increase_needs_notice, description
)
select key, category, value_type, unit, min_value, max_value, allows_unlimited,
  increase_needs_notice, description
from seed;

-- All together, so the rules between them are checked once, on the complete set.
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
select key, value, pg_catalog.now(), 'Initial value approved by the owner (CLAUDE.md §4)',
  '3a0e5f0c-0000-4000-8000-000000000001'
from seed
where value is not null;

-- What each feature needs before it opens.
insert into public.feature_requirements (feature, setting_key) values
  ('withdrawals', 'withdrawals.min_amount'),
  ('withdrawals', 'withdrawals.fee'),
  ('withdrawals', 'withdrawals.daily_amount_limit'),
  ('withdrawals', 'withdrawals.daily_count_limit'),
  ('withdrawals', 'withdrawals.address_change_freeze'),
  ('withdrawals', 'security.withdrawal_request_attempts'),
  ('withdrawals', 'security.withdrawal_request_window'),
  ('trades', 'risk.max_open_exposure'),
  ('trades', 'risk.max_trade_size'),
  ('trades', 'security.code_entry_attempts'),
  ('trades', 'security.code_entry_window'),
  ('sign_in', 'security.login_attempts'),
  ('sign_in', 'security.login_window'),
  ('sign_in', 'security.otp_attempts'),
  ('sign_in', 'security.otp_window'),
  ('marketing_rewards', 'marketing.monthly_budget'),
  ('level_downgrade', 'levels.downgrade_notice'),
  ('support', 'support.response_target'),
  ('account_closure', 'legal.retention_period'),
  ('deposits', 'deposits.min_amount'),
  ('deposits', 'deposits.confirmations'),
  ('deposits', 'aml.review_threshold'),
  ('deposits', 'aml.blocked_countries');

-- Money must be able to leave before it can come in.
insert into public.feature_requirements (feature, setting_key)
select 'deposits', setting_key from public.feature_requirements where feature = 'withdrawals';

drop table seed;
