import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { formatUsdt } from './format';

import { parseUsdt, serializeUsdt, subtractUsdt } from '.';

describe('formatUsdt', () => {
  it.each([
    ['0', '0.00', 'zero'],
    ['-0', '0.00', 'zero'],
    ['5', '5.00', 'positive'],
    ['0.1', '0.10', 'positive'],
    ['0.000001', '0.000001', 'positive'],
    ['-0.000001', '0.000001', 'negative'],
    ['999', '999.00', 'positive'],
    ['1000', '1,000.00', 'positive'],
    ['1042.5', '1,042.50', 'positive'],
    ['-30', '30.00', 'negative'],
    ['12400', '12,400.00', 'positive'],
    ['1234567.8901', '1,234,567.8901', 'positive'],
    ['100.500000', '100.50', 'positive'],
    ['99999999999999.999999', '99,999,999,999,999.999999', 'positive'],
  ])('%s is shown as %s (%s)', (input, text, sign) => {
    expect(formatUsdt(parseUsdt(input))).toEqual({ text, sign });
  });

  it.each([
    ['0', '0.00', 'zero'],
    ['5', '5.00', 'positive'],
    ['1042.5', '1,042.50', 'positive'],
    ['1042.509', '1,042.50', 'positive'],
    ['1042.999999', '1,042.99', 'positive'],
    ['0.009999', '0.00', 'zero'],
    ['-30.129', '30.12', 'negative'],
    ['-0.001', '0.00', 'zero'],
  ])('%s is shown short as %s (%s): cut, never rounded up', (input, text, sign) => {
    expect(formatUsdt(parseUsdt(input), 'short')).toEqual({ text, sign });
  });

  it('never shows a short amount larger than the exact one', () => {
    const max = 99_999_999_999_999_999_999n;
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max }), (micro) => {
        const digits = micro.toString().padStart(7, '0');
        const input = `${digits.slice(0, -6)}.${digits.slice(-6)}`;
        const shown = formatUsdt(parseUsdt(input), 'short').text.replaceAll(',', '');
        return (
          parseUsdt(shown).lte(parseUsdt(input)) &&
          parseUsdt(input).minus(parseUsdt(shown)).lt(0.01)
        );
      }),
    );
  });

  it('treats the difference of equal amounts as zero, never as negative', () => {
    const amount = parseUsdt('7.25');
    expect(formatUsdt(subtractUsdt(amount, amount))).toEqual({ text: '0.00', sign: 'zero' });
  });

  it('never changes the value', () => {
    const max = 99_999_999_999_999_999_999n;
    fc.assert(
      fc.property(fc.bigInt({ min: -max, max }), (micro) => {
        const abs = micro < 0n ? -micro : micro;
        const digits = abs.toString().padStart(7, '0');
        const input = `${micro < 0n ? '-' : ''}${digits.slice(0, -6)}.${digits.slice(-6)}`;
        const amount = parseUsdt(input);
        const { text, sign } = formatUsdt(amount);
        const back = `${sign === 'negative' ? '-' : ''}${text.replaceAll(',', '')}`;
        expect(serializeUsdt(parseUsdt(back))).toBe(serializeUsdt(amount));
        expect(text).toMatch(/^\d{1,3}(,\d{3})*\.\d{2,6}$/);
      }),
      { numRuns: 3_000 },
    );
  });
});
