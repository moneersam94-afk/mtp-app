// The bet and target steppers. Exact decimals, trimmed ("12.5", not "12.500000").
import { TradingDecimal as D } from '@/lib/money/trading';

const PLAIN = /^\d{1,14}(\.\d{1,6})?$/;

/** One step of the minimum bet up or down; an empty or invalid field goes to the minimum. */
export function stepBet(bet: string, min: string, direction: 1 | -1): string {
  const step = D(min);
  if (!PLAIN.test(bet)) return step.toFixed();
  const current = D(bet);
  return (direction > 0 ? current.plus(step) : D.max(step, current.minus(step))).toFixed();
}

/** One step of the target, kept inside the terms; an invalid field goes to the fallback. */
export function stepTarget(
  target: string,
  terms: { min_target: string; max_target: string },
  direction: 1 | -1,
  fallback: string,
): string {
  if (!/^\d{1,3}(\.\d{1,6})?$/.test(target)) return D(fallback).toFixed();
  const next = D(target).plus(D('0.25').times(direction));
  return D.min(D.max(next, terms.min_target), terms.max_target).toFixed();
}
