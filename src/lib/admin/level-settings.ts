// Shared by the admin page (server) and its forms (browser): no server-only imports here.

export const LEVELS = ['bronze', 'silver', 'gold', 'platinum', 'diamond'] as const;
export const LEVEL_FIELDS = [
  'min_capital',
  'weekly_trades',
  'performance_fee',
  'trade_cap',
  'daily_withdrawal_limit',
  'withdrawal_priority',
] as const;
export const LEVEL_RULES = [
  'levels.capital_average_period',
  'levels.downgrade_grace',
  'levels.downgrade_notice',
] as const;

export const RANKS = ['member', 'ambassador', 'gold_ambassador', 'partner'] as const;
export const RANK_FIELDS = ['direct_active', 'gen2_active', 'gen1_share', 'gen2_share'] as const;
export const RANK_RULES = [
  'ranks.active_window',
  'ranks.downgrade_grace',
  'ranks.downgrade_notice',
] as const;

export const REFERRAL_KEYS = [
  'referral.enabled',
  'referral.cookie_lifetime',
  'referral.join_reward',
  'referral.join_reward_min_trade',
  'referral.join_reward_hold',
  'referral.welcome_fee',
  'referral.welcome_period',
  'referral.hold_on_flag',
] as const;

/** One row of get_settings(), as these forms use it. */
export type SettingRow = {
  key: string;
  value_type: string;
  unit: string | null;
  min_value: string | null;
  max_value: string | null;
  allows_unlimited: boolean;
  /** Numbers travel as strings, "unlimited" as that word, booleans as booleans; null: never set. */
  value: unknown;
  version_id: number | null;
};

export const UNLIMITED = 'unlimited';

export type DurationUnit = 'days' | 'months';
export type Duration = { amount: string; unit: DurationUnit };

/**
 * An ISO 8601 duration as a number and days or months: "P30D", "P1M", "P2W" (14 days),
 * "P1Y" (12 months). Anything else (minutes, mixed values) is null: it cannot be shown as one.
 */
export function parseDuration(value: string | null): Duration | null {
  const match = value === null ? null : /^P(?:([1-9][0-9]*)([DMWY]))$/.exec(value);
  if (!match?.[1] || !match[2]) return null;
  const n = Number(match[1]);
  switch (match[2]) {
    case 'D':
      return { amount: String(n), unit: 'days' };
    case 'W':
      return { amount: String(n * 7), unit: 'days' };
    case 'M':
      return { amount: String(n), unit: 'months' };
    default:
      return { amount: String(n * 12), unit: 'months' };
  }
}

/** The number and unit the database expects, as ISO 8601: (30, days) → "P30D". */
export const formatDuration = ({ amount, unit }: Duration) =>
  `P${amount}${unit === 'days' ? 'D' : 'M'}`;

/** A whole number of days or months, 1 to 9999. */
export const isDurationAmount = (value: string) => /^[1-9][0-9]{0,3}$/.test(value);

const INTEGER = /^(0|[1-9][0-9]{0,8})$/;
const DECIMAL = /^(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?$/;

/** Whether text is a value the setting accepts (the database checks it again). */
export function isSettingNumber(
  row: Pick<SettingRow, 'value_type' | 'min_value' | 'max_value' | 'allows_unlimited'>,
  text: string,
): boolean {
  if (text === UNLIMITED) return row.allows_unlimited;
  if (!(row.value_type === 'integer' ? INTEGER : DECIMAL).test(text)) return false;
  const n = Number(text);
  return (
    (row.min_value === null || n >= Number(row.min_value)) &&
    (row.max_value === null || n <= Number(row.max_value))
  );
}

/** A stored number as the field shows it: no trailing zeros ("12.500000" → "12.5"). */
export function shownNumber(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.includes('.') ? value.replace(/\.?0+$/, '') : value;
}

/** A setting a field cannot change: its lowest and highest value are the same. */
export const isFixed = (row: Pick<SettingRow, 'min_value' | 'max_value'>) =>
  row.min_value !== null && row.min_value === row.max_value;
