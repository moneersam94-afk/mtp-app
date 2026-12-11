import { describe, expect, it } from 'vitest';

import { serializeUsdt } from '@/lib/money';

import {
  isAutoPercent,
  isJoinAmount,
  joinErrorKey,
  normalizeCode,
  plannedLoss,
  timeLeft,
} from './join';

describe('joinErrorKey', () => {
  it('reads the refusal the database names in the hint', () => {
    expect(joinErrorKey({ code: 'PT409', hint: 'quota' })).toBe('quota');
    expect(joinErrorKey({ code: 'PT409', hint: 'above_allowed' })).toBe('above_allowed');
    expect(joinErrorKey({ code: 'PT429', hint: 'too_many_codes' })).toBe('too_many_codes');
    expect(joinErrorKey({ code: 'PT503', hint: 'paused' })).toBe('paused');
    expect(joinErrorKey({ code: '22023', hint: 'below_min' })).toBe('below_min');
    expect(joinErrorKey({ code: 'PT409', hint: 'suspended' })).toBe('suspended');
  });

  it('falls back on the error code, then on a general message', () => {
    expect(joinErrorKey({ code: 'PT503' })).toBe('notAvailable');
    expect(joinErrorKey({ code: '22023' })).toBe('amount');
    expect(joinErrorKey({ code: '22023', hint: 'something else' })).toBe('amount');
    expect(joinErrorKey({ code: '42501' })).toBe('generic');
    expect(joinErrorKey(null)).toBe('generic');
  });
});

describe('amounts and shares', () => {
  it('accepts amounts the database accepts', () => {
    expect(isJoinAmount('10')).toBe(true);
    expect(isJoinAmount(' 10.123456 ')).toBe(true);
    expect(isJoinAmount('10.1234567')).toBe(false);
    expect(isJoinAmount('0')).toBe(false);
    expect(isJoinAmount('1e3')).toBe(false);
    expect(isJoinAmount('-5')).toBe(false);
  });

  it('accepts shares above 0 and up to 100 with two decimals', () => {
    expect(isAutoPercent('10')).toBe(true);
    expect(isAutoPercent('100')).toBe(true);
    expect(isAutoPercent('0.01')).toBe(true);
    expect(isAutoPercent('100.01')).toBe(false);
    expect(isAutoPercent('0')).toBe(false);
    expect(isAutoPercent('12.345')).toBe(false);
  });
});

describe('plannedLoss', () => {
  it('is the max-loss share of the amount, cut to six decimals', () => {
    expect(serializeUsdt(plannedLoss('200', '5.00')!)).toBe('10.000000');
    expect(serializeUsdt(plannedLoss('0.333333', '3.33')!)).toBe('0.011099');
    expect(serializeUsdt(plannedLoss('99999999999999.999999', '100')!)).toBe(
      '99999999999999.999999',
    );
  });

  it('is nothing for an amount the database would refuse', () => {
    expect(plannedLoss('', '5')).toBeNull();
    expect(plannedLoss('1.1234567', '5')).toBeNull();
  });
});

describe('codes and time', () => {
  it('reads a code as the database does', () => {
    expect(normalizeCode('  ab12cd ')).toBe('AB12CD');
  });

  it('counts down in days and hh:mm:ss', () => {
    const now = Date.parse('2026-12-07T10:00:00Z');
    expect(timeLeft('2026-12-07T10:00:05Z', now)).toEqual({ days: 0, time: '00:00:05' });
    expect(timeLeft('2026-12-08T12:30:00Z', now)).toEqual({ days: 1, time: '02:30:00' });
    expect(timeLeft('2026-12-07T10:00:00Z', now)).toBeNull();
    expect(timeLeft('2026-12-07T09:00:00Z', now)).toBeNull();
  });
});
