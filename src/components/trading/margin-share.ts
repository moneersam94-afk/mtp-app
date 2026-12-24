import { parseUsdt } from '@/lib/money';

// decimal.js's ROUND_DOWN: cut toward zero, so a quick fill never asks for more than there is.
const ROUND_DOWN = 1;

/**
 * A quick fill for the margin field: a share of the available demo balance, capped at the
 * instrument's maximum and cut to cents. Display only: the server checks the margin it receives.
 */
export function marginShare(available: string, max: string, percent: number): string {
  const share = parseUsdt(available).times(percent).dividedBy(100);
  const cap = parseUsdt(max);
  return (share.greaterThan(cap) ? cap : share).toDecimalPlaces(2, ROUND_DOWN).toFixed(2);
}
