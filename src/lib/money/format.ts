import { serializeUsdt, type Usdt } from './index.ts';

export type FormattedAmount = {
  /** Digits with separators and no sign, for example "1,042.50". */
  text: string;
  sign: 'positive' | 'negative' | 'zero';
};

/**
 * Formats an amount for display, with Western digits in both languages.
 *
 * It works on the exact text, so nothing is ever rounded:
 *   - "exact" (history, statements): at least two decimals, and every further one that is
 *     not zero;
 *   - "short" (balances and totals, approved by the owner for task 1.4): two decimals, the
 *     rest cut off, so a balance is never shown as more than it is.
 */
export function formatUsdt(amount: Usdt, precision: 'exact' | 'short' = 'exact'): FormattedAmount {
  const exact = serializeUsdt(amount);
  const negative = exact.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? exact.slice(1) : exact).split('.');
  const grouped = whole.replace(/\B(?=(?:\d{3})+$)/g, ',');
  const decimals =
    precision === 'short'
      ? fraction.padEnd(2, '0').slice(0, 2)
      : fraction.replace(/0+$/, '').padEnd(2, '0');
  const shownZero = /^[0,]+$/.test(grouped) && /^0+$/.test(decimals);

  return {
    text: `${grouped}.${decimals}`,
    sign: amount.isZero() || shownZero ? 'zero' : negative ? 'negative' : 'positive',
  };
}
