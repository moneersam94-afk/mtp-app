import { describe, expect, it } from 'vitest';

import {
  initialOf,
  isUsernameForm,
  isUsernameStatus,
  normalizeUsername,
  retryAt,
  usernameErrorKey,
} from './username';

describe('the username form', () => {
  it('keeps names as the database does: trimmed and lowercase', () => {
    expect(normalizeUsername('  Ali.One ')).toBe('ali.one');
  });

  it('accepts the allowed form', () => {
    for (const name of ['abc', 'a.b_c9', 'a'.repeat(20), 'ali_99']) {
      expect(isUsernameForm(name), name).toBe(true);
    }
  });

  it('refuses what the database refuses', () => {
    for (const name of [
      'ab',
      'a'.repeat(21),
      '1abc',
      '_abc',
      'ali..x',
      'ali.',
      'ali-x',
      'ali x',
      'عليabc',
      'аli',
      'Ali',
    ]) {
      expect(isUsernameForm(name), name).toBe(false);
    }
  });

  it('knows the answers of the check', () => {
    expect(isUsernameStatus('available')).toBe(true);
    expect(isUsernameStatus('free')).toBe(false);
    expect(isUsernameStatus(null)).toBe(false);
  });

  it('shows the first letter, capitalized, when there is no picture', () => {
    expect(initialOf('ali.one')).toBe('A');
    expect(initialOf(null)).toBe('?');
    expect(initialOf('')).toBe('?');
  });
});

describe('a refused name', () => {
  it('reads the reason from the hint', () => {
    expect(usernameErrorKey({ code: 'PT409', hint: 'taken' })).toBe('taken');
    expect(usernameErrorKey({ code: 'PT409', hint: 'reserved' })).toBe('reserved');
    expect(usernameErrorKey({ code: '22023', hint: 'invalid' })).toBe('invalid');
    expect(usernameErrorKey({ code: 'PT429', hint: 'too_soon' })).toBe('too_soon');
    expect(usernameErrorKey({ code: 'PT409', hint: 'closed' })).toBe('closed');
    expect(usernameErrorKey({ code: '42501' })).toBe('generic');
    expect(usernameErrorKey(null)).toBe('generic');
  });

  it('reads when a change may be tried again, as PostgreSQL writes the time', () => {
    expect(retryAt({ hint: 'too_soon', details: '2027-01-04 10:00:00.5+00' })).toBe(
      '2027-01-04T10:00:00.500Z',
    );
    expect(retryAt({ hint: 'too_soon', details: '2027-01-04 13:00:00+03' })).toBe(
      '2027-01-04T10:00:00.000Z',
    );
    expect(retryAt({ hint: 'too_soon', details: 'soon' })).toBeNull();
    expect(retryAt({ hint: 'taken', details: '2027-01-04 10:00:00+00' })).toBeNull();
    expect(retryAt(null)).toBeNull();
  });
});
