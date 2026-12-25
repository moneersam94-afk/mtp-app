import { describe, expect, it } from 'vitest';

import { stepBet, stepTarget } from './steps';

describe('stepBet', () => {
  it('steps by the minimum and never goes under it', () => {
    expect(stepBet('', '0.5', 1)).toBe('0.5');
    expect(stepBet('abc', '0.5', -1)).toBe('0.5');
    expect(stepBet('10', '0.5', 1)).toBe('10.5');
    expect(stepBet('10.5', '0.5', -1)).toBe('10');
    expect(stepBet('0.5', '0.5', -1)).toBe('0.5');
    expect(stepBet('0.1', '0.2', 1)).toBe('0.3');
  });
});

describe('stepTarget', () => {
  const terms = { min_target: '1.01', max_target: '50' };
  it('steps by 0.25 inside the terms', () => {
    expect(stepTarget('2', terms, 1, '2.375')).toBe('2.25');
    expect(stepTarget('2', terms, -1, '2.375')).toBe('1.75');
    expect(stepTarget('1.1', terms, -1, '2.375')).toBe('1.01');
    expect(stepTarget('49.9', terms, 1, '2.375')).toBe('50');
    expect(stepTarget('x', terms, 1, '2.375')).toBe('2.375');
  });
});
