import { serializeUsdt, type Usdt } from '.';

export type FormattedAmount = {
  /** Digits with separators and no sign, for example "1,042.50". */
  text: string;
  sign: 'positive' | 'negative' | 'zero';
};

/**
 * Formats an amount for display, with Western digits in both languages.
 *
 * It works on the exact text, so nothing is rounded: at least two decimals are shown, and
 * further ones only when they are not zero. Whether long amounts should be shortened on
 * screen depends on the open rounding decision (before task 1.2).
 */
export function formatUsdt(amount: Usdt): FormattedAmount {
  const exact = serializeUsdt(amount);
  const negative = exact.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? exact.slice(1) : exact).split('.');
  const grouped = whole.replace(/\B(?=(?:\d{3})+$)/g, ',');
  const decimals = fraction.replace(/0+$/, '').padEnd(2, '0');

  return {
    text: `${grouped}.${decimals}`,
    sign: negative ? 'negative' : amount.isZero() ? 'zero' : 'positive',
  };
}
