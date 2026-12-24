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
  readWithdrawalAddress,
  inLanguage,
  listArgs,
  listHref,
  readListFilters,
  toCsv,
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
    [{ code: 'PT409', hint: 'nothing_to_reset' }, 'nothingToReset'],
    [{ code: 'PT409', hint: 'not_linked' }, 'notLinked'],
    [{ code: 'PT409', hint: 'last_method' }, 'lastMethod'],
    [{ code: 'PT409', hint: 'email_taken' }, 'emailTaken'],
    [{ code: 'PT409', hint: 'same_email' }, 'sameEmail'],
    [{ code: 'PT409', hint: 'taken' }, 'usernameTaken'],
    [{ code: 'PT409', hint: 'reserved' }, 'usernameReserved'],
    [{ code: 'PT409', hint: 'same_username' }, 'sameUsername'],
    [{ code: '22023', hint: 'email' }, 'emailInvalid'],
    [{ code: '22023', hint: 'invalid' }, 'usernameInvalid'],
    [{ code: '22023', hint: 'ticket' }, 'ticket'],
    [{ code: '22023', hint: 'address_format' }, 'addressFormat'],
    [{ code: '22023', hint: 'address_blocked' }, 'addressBlocked'],
    [{ code: 'PT409', hint: 'address_locked' }, 'addressLocked'],
    [{ code: 'PT409', hint: 'same_address' }, 'sameAddress'],
    [{ code: 'PT409', hint: 'no_address' }, 'noAddress'],
    [{ code: 'PT409', hint: 'closed' }, 'alreadyClosed'],
    [{ code: 'PT409', hint: 'not_closed' }, 'notClosed'],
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

  it('is read for a closed account, which has no email address', () => {
    const closed = { ...profile, account: { ...profile.account, email: null } };
    expect(readProfile(closed)?.account.email).toBe('');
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

  it('reads the security fields, and drops them when they do not fit', () => {
    const held = '2027-03-01T10:00:00Z';
    const full = readStanding({
      ...standing,
      two_factor_apps: 1,
      passkeys: 2,
      withdrawals_held_until: held,
    });
    expect([full?.two_factor_apps, full?.passkeys, full?.withdrawals_held_until]).toEqual([
      1,
      2,
      held,
    ]);
    expect(readStanding({ ...standing })?.passkeys).toBeUndefined();
    const odd = readStanding({ ...standing, passkeys: 'two', withdrawals_held_until: 5 });
    expect(odd).not.toBeNull();
    expect(odd?.passkeys).toBeUndefined();
    expect(odd?.withdrawals_held_until).toBeUndefined();
  });

  it('reads what is linked, and drops it when it does not fit', () => {
    const linked = { google: ['a@b.co'], wallet: null, password: false, email_code: true };
    expect(readStanding({ ...standing, linked })?.linked).toEqual(linked);
    for (const wrong of [null, { ...linked, google: 'a@b.co' }, { ...linked, wallet: 7 }]) {
      const odd = readStanding({ ...standing, linked: wrong });
      expect(odd).not.toBeNull();
      expect(odd?.linked).toBeUndefined();
    }
  });
});

describe('the withdrawal address', () => {
  const address = {
    address: '0x' + 'ab'.repeat(20),
    approved_at: '2027-02-12T10:00:00Z',
    frozen_until: null,
    set_by_admin: true,
    locked: false,
  };

  it('reads what the database returns', () => {
    expect(readWithdrawalAddress(address)).toEqual(address);
    expect(
      readWithdrawalAddress({ ...address, frozen_until: '2027-02-14T10:00:00Z' }),
    ).not.toBeNull();
  });

  it('refuses anything else', () => {
    expect(readWithdrawalAddress(null)).toBeNull();
    expect(readWithdrawalAddress({ ...address, set_by_admin: 'yes' })).toBeNull();
    expect(readWithdrawalAddress({ ...address, frozen_until: 5 })).toBeNull();
  });
});

describe('the list of subscribers', () => {
  it('reads the filters in the address and drops unknown ones', () => {
    const filters = readListFilters({
      q: ' ali ',
      kyc: 'approved',
      state: 'gone',
      balance: 'yes',
      sort: 'balance',
      page: '3',
    });
    expect(filters).toEqual({
      query: 'ali',
      kyc: 'approved',
      state: null,
      balance: 'yes',
      sort: 'balance',
      page: 3,
    });
    expect(readListFilters({ page: '0' }).page).toBe(1);
    expect(readListFilters({ page: '1.5', sort: 'x' })).toMatchObject({ page: 1, sort: 'newest' });
  });

  it('passes only the filters set to the database', () => {
    expect(listArgs(readListFilters({ balance: 'no' }))).toEqual({
      p_has_balance: false,
      p_sort: 'newest',
    });
  });

  it('keeps the filters when changing page', () => {
    expect(listHref(readListFilters({ q: 'a b', state: 'frozen' }), 2)).toBe(
      '/admin/subscribers?q=a+b&state=frozen&page=2',
    );
    expect(listHref(readListFilters({}), 1)).toBe('/admin/subscribers');
  });
});

describe('the CSV export', () => {
  it('quotes every cell and defuses formulas a subscriber could type', () => {
    expect(
      toCsv([
        ['name', 'amount'],
        ['=HYPERLINK("x")', '12.500000'],
        [null, '-1'],
      ]),
    ).toBe('\uFEFF"name","amount"\r\n"\'=HYPERLINK(""x"")","12.500000"\r\n"","\'-1"\r\n');
  });
});

describe('a message in two languages', () => {
  it('falls back to the language written', () => {
    expect(inLanguage({ ar: 'مرحبا', en: 'Hello' }, 'en')).toBe('Hello');
    expect(inLanguage({ en: 'Hello' }, 'ar')).toBe('Hello');
    expect(inLanguage({}, 'ar')).toBe('');
  });
});
