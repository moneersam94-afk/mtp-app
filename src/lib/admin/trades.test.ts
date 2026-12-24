import { describe, expect, it } from 'vitest';

import {
  adminErrorKey,
  isOverLimit,
  isPositiveDecimal,
  isReason,
  isResultPercent,
  localInputToIso,
  PROOF_MAX_BYTES,
  proofPath,
} from './trades';

describe('adminErrorKey', () => {
  it.each([
    [{ code: 'PT503', message: 'This feature is not available yet' }, 'notAvailable'],
    [{ code: 'PT409', message: 'Entry to this trade is already closed' }, 'conflict'],
    [{ code: '23505', message: 'Another open trade uses this code' }, 'codeTaken'],
    [{ code: '22023', message: 'A reason is required' }, 'invalid'],
    [{ code: '42501', message: 'A fresh two-factor code is required' }, 'freshCode'],
    [{ code: '42501', message: 'Permission required: trades.manage' }, 'generic'],
    [
      { code: '22023', message: 'The loss is above the declared max-loss', hint: 'over_limit' },
      'overLimit',
    ],
    [
      { code: 'PT409', message: 'The result is already 2 percent', hint: 'same_result' },
      'sameResult',
    ],
    [
      { code: 'PT409', message: 'Only an executed trade can be closed', hint: 'not_executed' },
      'conflict',
    ],
    [{ code: '42501', message: 'Only the owner', hint: 'owner_only' }, 'ownerOnly'],
    [{ code: 'PT409', message: 'x', hint: 'not_paused' }, 'notPaused'],
    [{ code: 'PT409', message: 'x', hint: 'not_found' }, 'notFound'],
    [{ code: 'PT409', message: 'x', hint: 'already_reviewed' }, 'alreadyReviewed'],
    [{ code: 'PT409', message: 'x', hint: 'account_closed' }, 'accountClosed'],
    [{ code: '22023', message: 'x', hint: 'not_enough_reserve' }, 'notEnoughReserve'],
    [{ code: '22023', message: 'x', hint: 'bad_evidence' }, 'badEvidence'],
    [{ code: '22023', message: 'x', hint: 'above_max_multiplier' }, 'aboveMaxMultiplier'],
    [{ code: 'PT503', message: 'x', hint: 'missing' }, 'missingValues'],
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

describe('isResultPercent', () => {
  it.each(['0', '2.5', '-1.25', '-100', '-100.0000', '12345.6789', '0.0001', '-0'])(
    'accepts %s',
    (value) => {
      expect(isResultPercent(value)).toBe(true);
    },
  );

  it.each([
    '',
    '-100.0001',
    '-101',
    '1.23456',
    '123456',
    '01',
    '1.',
    '.5',
    '+2',
    '2%',
    '1,5',
    ' 2',
  ])('refuses %j', (value) => {
    expect(isResultPercent(value)).toBe(false);
  });
});

describe('isOverLimit', () => {
  it('is a loss larger than the max-loss, and nothing else', () => {
    expect(isOverLimit('-5', '5')).toBe(false);
    expect(isOverLimit('-5.0001', '5')).toBe(true);
    expect(isOverLimit('-100', '99.99')).toBe(true);
    expect(isOverLimit('7', '5')).toBe(false);
    expect(isOverLimit('-7.', '5')).toBe(false);
  });
});

describe('proofPath', () => {
  it('puts a proof in the trade folder with the type extension', () => {
    expect(proofPath(12, { type: 'image/jpeg', size: 10 }, 'abc-1')).toBe('12/abc-1.jpg');
    expect(proofPath(12, { type: 'application/pdf', size: PROOF_MAX_BYTES }, 'x')).toBe('12/x.pdf');
  });

  it('refuses other types, empty files and files over 10 MB', () => {
    expect(proofPath(12, { type: 'image/gif', size: 10 }, 'x')).toBeNull();
    expect(proofPath(12, { type: 'image/png', size: 0 }, 'x')).toBeNull();
    expect(proofPath(12, { type: 'image/png', size: PROOF_MAX_BYTES + 1 }, 'x')).toBeNull();
  });
});
