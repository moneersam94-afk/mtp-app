import { describe, expect, it } from 'vitest';

import { marginShare } from './margin-share';

describe('marginShare', () => {
  it('takes a share of the available balance, cut to cents', () => {
    expect(marginShare('8420.555', '50000', 25)).toBe('2105.13');
    expect(marginShare('100.009', '50000', 100)).toBe('100.00');
  });

  it('never goes above the instrument maximum', () => {
    expect(marginShare('8420', '5000', 75)).toBe('5000.00');
  });

  it('gives zero for an empty balance', () => {
    expect(marginShare('0', '5000', 50)).toBe('0.00');
  });
});
