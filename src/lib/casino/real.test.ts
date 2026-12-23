import { describe, expect, it } from 'vitest';

import { hasCasinoBalance, isBlocker, isMoneyAmount, realHint, realView } from './real';

const status = (patch: Partial<Parameters<typeof realView>[0]> = {}) => ({
  open: true,
  closed_reason: null,
  blockers: [],
  casino: '0',
  ...patch,
});

describe('realView', () => {
  it('keeps the placeholder while real money is off and the casino is empty', () => {
    expect(realView(status({ open: false, closed_reason: 'real_off' }), false)).toBe('comingSoon');
    expect(
      realView(status({ open: false, closed_reason: 'real_off', casino: '0.000000' }), false),
    ).toBe('comingSoon');
  });

  it('shows the way out when money is in the casino and it is closed', () => {
    for (const closed_reason of ['real_off', 'paused', 'kill']) {
      expect(realView(status({ open: false, closed_reason, casino: '12.5' }), true)).toBe('closed');
    }
  });

  it('explains a pause or the kill switch even with an empty casino', () => {
    expect(realView(status({ open: false, closed_reason: 'paused' }), true)).toBe('closed');
    expect(realView(status({ open: false, closed_reason: 'kill' }), true)).toBe('closed');
  });

  it('asks for the risk text or lists the blockers before the games', () => {
    expect(realView(status({ blockers: ['kyc'] }), true)).toBe('blocked');
    expect(realView(status(), false)).toBe('blocked');
    expect(realView(status(), true)).toBe('ready');
  });
});

describe('helpers', () => {
  it('sees a casino balance', () => {
    expect(hasCasinoBalance('0.000001')).toBe(true);
    expect(hasCasinoBalance('0.000000')).toBe(false);
  });
  it('knows the hints and blockers it has text for', () => {
    expect(realHint('not_enough_casino')).toBe('not_enough_casino');
    expect(realHint('reminder_due')).toBeNull();
    expect(realHint(undefined)).toBeNull();
    expect(isBlocker('kyc')).toBe(true);
    expect(isBlocker('other')).toBe(false);
  });
  it('accepts a positive amount with up to 6 decimals', () => {
    expect(isMoneyAmount(' 10.123456 ')).toBe(true);
    expect(isMoneyAmount('0')).toBe(false);
    expect(isMoneyAmount('1.1234567')).toBe(false);
  });
});
