import { describe, expect, it } from 'vitest';

import { adminErrorKey, isPositiveDecimal, isReason, localInputToIso } from './trades';

describe('adminErrorKey', () => {
  it.each([
    [{ code: 'PT503', message: 'This feature is not available yet' }, 'notAvailable'],
    [{ code: 'PT409', message: 'Entry to this trade is already closed' }, 'conflict'],
    [{ code: '23505', message: 'Another open trade uses this code' }, 'codeTaken'],
    [{ code: '22023', message: 'A reason is required' }, 'invalid'],
    [{ code: '42501', message: 'A fresh two-factor code is required' }, 'freshCode'],
    [{ code: '42501', message: 'Permission required: trades.manage' }, 'generic'],
    [{ code: 'XX000', message: 'boom' }, 'generic'],
    [null, 'generic'],
  ] as const)('maps %o to %s', (error, key) => {
    expect(adminErrorKey(error)).toBe(key);
  });
});

describe('isPositiveDecimal', () => {
  it.each(['1', '0.5', '1000', '1000.123456', '0.000001'])('accepts %s', (value) => {
    expect(isPositiveDecimal(value, 6)).toBe(true);
  });

  it.each(['', '0', '0.000000', '-1', '01', '1.', '.5', '1.1234567', '1,5', '1e3', ' 1'])(
    'refuses %j',
    (value) => {
      expect(isPositiveDecimal(value, 6)).toBe(false);
    },
  );

  it('counts decimals per field', () => {
    expect(isPositiveDecimal('1950.1234567891', 10)).toBe(true);
    expect(isPositiveDecimal('5.125', 2)).toBe(false);
  });
});

describe('isReason', () => {
  it('needs three characters once trimmed', () => {
    expect(isReason('abc')).toBe(true);
    expect(isReason('  ab  ')).toBe(false);
  });
});

describe('localInputToIso', () => {
  it('turns a local time into a UTC instant', () => {
    expect(localInputToIso('2026-12-05T10:30')).toBe(new Date(2026, 11, 5, 10, 30).toISOString());
  });

  it('gives nothing for an empty or broken value', () => {
    expect(localInputToIso('')).toBeNull();
    expect(localInputToIso('not a date')).toBeNull();
  });
});
