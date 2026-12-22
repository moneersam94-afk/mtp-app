import { describe, expect, it } from 'vitest';

import {
  activeSuspension,
  isShortSearch,
  readDeviceReport,
  readProfile,
  readStanding,
  readSearch,
  readUserId,
  subscriberErrorKey,
} from './subscribers';

const profile = {
  account: { id: 'u1', email: 'a@example.test', username: 'ali', roles: [] },
  kyc: { status: 'unverified' },
  suspensions: [
    { id: 2, active: false },
    { id: 1, active: true },
  ],
  balances: {
    available: '1000.000000',
    in_trades: '0.000000',
    pending_withdrawal: '0.000000',
    pending_rewards: '0.000000',
  },
  history: [],
  trades: [],
  deposits: [],
  withdrawals: [],
  withdrawal_addresses: [],
  referees: [],
  flags: { same_id_number: [], same_withdrawal_address: [] },
};

describe('a refusal from the database', () => {
  it.each([
    [{ code: 'PT409', hint: 'already_suspended' }, 'alreadySuspended'],
    [{ code: 'PT409', hint: 'not_suspended' }, 'notSuspended'],
    [{ code: 'PT409', hint: 'no_picture' }, 'noPicture'],
    [{ code: 'PT409', hint: 'no_flag' }, 'noFlag'],
    [{ code: 'PT409', hint: 'self' }, 'self'],
    [{ code: 'PT409', hint: 'staff' }, 'staff'],
    [{ code: 'PT409', hint: 'something_else' }, 'generic'],
    [{ code: '22023', hint: 'reason' }, 'reason'],
    [{ code: '22023', hint: 'ends_at' }, 'endsAt'],
    [{ code: '22023' }, 'generic'],
    [{ code: 'P0002' }, 'notFound'],
    [{ code: '42501', message: 'A fresh two-factor code is required' }, 'freshCode'],
    [{ code: '42501', message: 'Permission required: subscribers.manage' }, 'generic'],
    [null, 'generic'],
  ] as const)('%j reads as %s', (error, key) => {
    expect(subscriberErrorKey(error)).toBe(key);
  });
});

describe('the search', () => {
  it('is trimmed and kept to 100 characters', () => {
    expect(readSearch('  ali ')).toBe('ali');
    expect(readSearch('x'.repeat(150))).toHaveLength(100);
    expect(readSearch(['a', 'b'])).toBe('');
    expect(readSearch(undefined)).toBe('');
  });

  it('needs 3 characters, or none for the newest', () => {
    expect(isShortSearch('')).toBe(false);
    expect(isShortSearch('ab')).toBe(true);
    expect(isShortSearch('abc')).toBe(false);
  });
});

describe('an account in the address', () => {
  it('is a UUID or nothing', () => {
    expect(readUserId('00000000-0000-4000-8000-000000000001')).toBe(
      '00000000-0000-4000-8000-000000000001',
    );
    expect(readUserId('1; drop table')).toBeNull();
    expect(readUserId(undefined)).toBeNull();
  });
});

describe('the profile document', () => {
  it('is read when it has the parts the screen relies on', () => {
    expect(readProfile(profile)?.account.username).toBe('ali');
  });

  it('is refused when a part is missing or of the wrong kind', () => {
    expect(readProfile(null)).toBeNull();
    expect(readProfile({ ...profile, trades: null })).toBeNull();
    expect(
      readProfile({ ...profile, balances: { ...profile.balances, available: 1000 } }),
    ).toBeNull();
    expect(readProfile({ ...profile, flags: { same_id_number: [] } })).toBeNull();
    expect(readProfile({ ...profile, account: { ...profile.account, id: 7 } })).toBeNull();
  });

  it('finds the suspension in force', () => {
    expect(activeSuspension(readProfile(profile)!)?.id).toBe(1);
    expect(activeSuspension(readProfile({ ...profile, suspensions: [] })!)).toBeNull();
  });
});

describe('the device report', () => {
  const report = {
    devices: [],
    networks: [],
    flags: [{ kind: 'shared_device', subject: '4', accounts: [], review: null }],
  };

  it('is read when its lists are there and its flags are known', () => {
    expect(readDeviceReport(report)?.flags[0]?.kind).toBe('shared_device');
  });

  it('is refused otherwise', () => {
    expect(readDeviceReport(null)).toBeNull();
    expect(readDeviceReport({ ...report, devices: null })).toBeNull();
    expect(readDeviceReport({ ...report, flags: [{ kind: 'something_else' }] })).toBeNull();
  });
});

describe('the account standing', () => {
  const standing = { frozen: true, sessions: 2, scopes: { '1': 'full' }, actions: [] };

  it('is read when its parts are there', () => {
    expect(readStanding(standing)?.scopes['1']).toBe('full');
  });

  it('is refused otherwise', () => {
    expect(readStanding(null)).toBeNull();
    expect(readStanding({ ...standing, frozen: 'yes' })).toBeNull();
    expect(readStanding({ ...standing, sessions: '2' })).toBeNull();
    expect(readStanding({ ...standing, actions: null })).toBeNull();
  });
});
