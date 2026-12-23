// The real-money casino as the screens show it. Display only: the database decides who may
// play, every limit and every amount. Amounts stay exact decimal text.
import { isPositiveDecimal } from '@/lib/admin/trades';

export type RealStatus = {
  open: boolean;
  closed_reason: string | null;
  blockers: string[];
  casino: string;
};

/** What `/real/casino` shows, from the status the database returns. */
export type RealView = 'comingSoon' | 'closed' | 'blocked' | 'ready';

/** Real money off with nothing in the casino keeps the placeholder; any other closure explains itself. */
export function realView(status: RealStatus, disclosureAccepted: boolean): RealView {
  if (!status.open) {
    return status.closed_reason === 'real_off' && !hasCasinoBalance(status.casino)
      ? 'comingSoon'
      : 'closed';
  }
  return status.blockers.length > 0 || !disclosureAccepted ? 'blocked' : 'ready';
}

/** The way out stays whenever there is money in the casino. */
export const hasCasinoBalance = (casino: string) => /[1-9]/.test(casino);

export const BLOCKERS = [
  'kyc',
  'age',
  'country',
  'connection',
  'acknowledgement',
  'locked',
  'suspended',
] as const;
export type Blocker = (typeof BLOCKERS)[number];
export const isBlocker = (value: string): value is Blocker =>
  (BLOCKERS as readonly string[]).includes(value);

/** The hints a real bet or a transfer can be refused with, each with its own text. */
export const REAL_HINTS = [
  'above_max_payout',
  'bet_too_small',
  'casino_closed',
  'daily_bet_limit',
  'daily_loss_limit',
  'loss_limit',
  'missing',
  'not_eligible',
  'not_enough_available',
  'not_enough_casino',
  'not_enough_reserve',
  'not_latest',
  'table_unavailable',
  'too_fast',
  'transfer_limit',
] as const;
export type RealHint = (typeof REAL_HINTS)[number];
export const realHint = (hint: string | undefined): RealHint | null =>
  REAL_HINTS.find((known) => known === hint) ?? null;

export const MONEY_LIMIT_KINDS = [
  'transfer_day',
  'transfer_week',
  'transfer_month',
  'loss_day',
  'loss_week',
  'loss_month',
] as const;
export type MoneyLimitKind = (typeof MONEY_LIMIT_KINDS)[number];

/** A transfer or limit amount: a positive decimal with up to 6 decimals. */
export const isMoneyAmount = (value: string) => isPositiveDecimal(value.trim(), 6);
