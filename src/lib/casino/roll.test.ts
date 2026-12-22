import { describe, expect, it } from 'vitest';

import {
  allowedChance,
  betProblem,
  hundredthsText,
  previewRoll,
  thresholdFor,
  toHundredths,
  type RollTerms,
} from './roll';

const TERMS: RollTerms = {
  open: true,
  house_edge: '5',
  max_multiplier: '50',
  min_chance: '1.9',
  max_chance: '95',
  default_chance: '40',
  min_bet: '0.1',
};

describe('Crown Roll display helpers', () => {
  it('shows hundredths with two decimals', () => {
    expect(hundredthsText(0)).toBe('0.00');
    expect(hundredthsText(5)).toBe('0.05');
    expect(hundredthsText(9999)).toBe('99.99');
    expect(hundredthsText(4000)).toBe('40.00');
  });

  it('reads a chance with up to two decimals only', () => {
    expect(toHundredths('40')).toBe(4000);
    expect(toHundredths('1.9')).toBe(190);
    expect(toHundredths('0.07')).toBe(7);
    expect(toHundredths('1.999')).toBeNull();
    expect(toHundredths('4e1')).toBeNull();
    expect(toHundredths('')).toBeNull();
  });

  it('puts the threshold on the right side', () => {
    expect(thresholdFor(4000, false)).toBe(4000);
    expect(thresholdFor(4000, true)).toBe(5999);
  });

  it('keeps the chance inside the allowed range', () => {
    expect(allowedChance('1.9', TERMS)).toBe(190);
    expect(allowedChance('1.89', TERMS)).toBeNull();
    expect(allowedChance('95', TERMS)).toBe(9500);
    expect(allowedChance('95.01', TERMS)).toBeNull();
  });

  it('previews the multiplier and payout like the database', () => {
    expect(previewRoll(TERMS, 4000, '10')).toEqual({ multiplier: '2.375000', payout: '23.750000' });
    expect(previewRoll(TERMS, 190, null)).toEqual({ multiplier: '50.000000', payout: null });
    // 95 / 0.07 = 1357.142857142..., rounded half up at the sixth decimal.
    expect(previewRoll(TERMS, 7, '1').multiplier).toBe('1357.142857');
  });

  it('checks a bet', () => {
    expect(betProblem('10', TERMS, '1000')).toBeNull();
    expect(betProblem('0.1', TERMS, '1000')).toBeNull();
    expect(betProblem('0.09', TERMS, '1000')).toBe('min');
    expect(betProblem('1000.01', TERMS, '1000')).toBe('chips');
    expect(betProblem('abc', TERMS, '1000')).toBe('format');
    expect(betProblem('1.1234567', TERMS, '1000')).toBe('format');
  });
});
