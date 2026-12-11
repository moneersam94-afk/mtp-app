import { isPositiveDecimal } from '@/lib/admin/trades';
import { assertUsdt, parseUsdt, type Usdt } from '@/lib/money';

/** What a subscriber is told when the database refuses a join or a code. */
export type JoinErrorKey =
  | 'already_joined'
  | 'entry_closed'
  | 'not_open_yet'
  | 'quota'
  | 'below_min'
  | 'above_allowed'
  | 'too_many_codes'
  | 'paused'
  | 'suspended'
  | 'notAvailable'
  | 'amount'
  | 'generic';

const HINTS = new Set<JoinErrorKey>([
  'already_joined',
  'entry_closed',
  'not_open_yet',
  'quota',
  'below_min',
  'above_allowed',
  'too_many_codes',
  'paused',
  'suspended',
]);

/**
 * The database names each refusal in the error's hint (supabase/migrations/..._trade_joins.sql).
 * Without one: PT503 is a closed feature, 22023 a value it does not accept.
 */
export function joinErrorKey(error: { code?: string; hint?: string | null } | null): JoinErrorKey {
  const hint = error?.hint as JoinErrorKey | undefined;
  if (hint && HINTS.has(hint)) return hint;
  if (error?.code === 'PT503') return 'notAvailable';
  if (error?.code === '22023') return 'amount';
  return 'generic';
}

/** An amount the database accepts: above zero, at most six decimals. */
export const isJoinAmount = (value: string) => isPositiveDecimal(value.trim(), 6);

/** A share of the balance the database accepts: above 0, at most 100, two decimals. */
export function isAutoPercent(value: string): boolean {
  const text = value.trim();
  return isPositiveDecimal(text, 2) && parseUsdt(text).lte(100);
}

/**
 * The most the amount can lose if the stop-loss is hit, cut to six decimals (rounding mode 1
 * is "down"). Shown only to help the person decide: the result itself comes from the trade's
 * real outcome (task 1.7), with its own rounding rule.
 */
export function plannedLoss(amount: string, maxLossPercent: string): Usdt | null {
  if (!isJoinAmount(amount)) return null;
  return assertUsdt(
    parseUsdt(amount.trim()).times(maxLossPercent).dividedBy(100).toDecimalPlaces(6, 1),
  );
}

/** A code as the database reads it: no spaces, capital letters. */
export const normalizeCode = (value: string) => value.trim().toUpperCase();

/** Time left until `target`, as days and hh:mm:ss. Null once it has passed. */
export function timeLeft(target: string, now: number): { days: number; time: string } | null {
  const seconds = Math.floor((new Date(target).getTime() - now) / 1000);
  if (seconds <= 0) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const days = Math.floor(seconds / 86_400);
  const rest = seconds % 86_400;
  return {
    days,
    time: `${pad(Math.floor(rest / 3600))}:${pad(Math.floor((rest % 3600) / 60))}:${pad(rest % 60)}`,
  };
}
