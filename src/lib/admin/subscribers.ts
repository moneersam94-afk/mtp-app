/**
 * The subscribers screens of the admin (task 1.9b). The database decides and returns the
 * profile as one JSON document (supabase/migrations/20261216100000_subscribers.sql); this
 * file names its parts and reads the database's refusals.
 */

export type SubscriberErrorKey =
  | 'generic'
  | 'freshCode'
  | 'reason'
  | 'endsAt'
  | 'alreadySuspended'
  | 'notSuspended'
  | 'self'
  | 'staff'
  | 'noPicture'
  | 'noFlag'
  | 'nothingToReset'
  | 'notLinked'
  | 'lastMethod'
  | 'emailInvalid'
  | 'emailTaken'
  | 'sameEmail'
  | 'usernameInvalid'
  | 'usernameTaken'
  | 'usernameReserved'
  | 'sameUsername'
  | 'ticket'
  | 'addressLocked'
  | 'sameAddress'
  | 'noAddress'
  | 'addressFormat'
  | 'addressRefused'
  | 'addressBlocked'
  | 'notFound';

const CONFLICTS: Record<string, SubscriberErrorKey> = {
  already_suspended: 'alreadySuspended',
  not_suspended: 'notSuspended',
  self: 'self',
  staff: 'staff',
  no_picture: 'noPicture',
  no_flag: 'noFlag',
  nothing_to_reset: 'nothingToReset',
  not_linked: 'notLinked',
  last_method: 'lastMethod',
  email_taken: 'emailTaken',
  same_email: 'sameEmail',
  taken: 'usernameTaken',
  reserved: 'usernameReserved',
  same_username: 'sameUsername',
  address_locked: 'addressLocked',
  same_address: 'sameAddress',
  no_address: 'noAddress',
};

const REFUSED_VALUES: Record<string, SubscriberErrorKey> = {
  reason: 'reason',
  ends_at: 'endsAt',
  email: 'emailInvalid',
  invalid: 'usernameInvalid',
  ticket: 'ticket',
  address_format: 'addressFormat',
  address_refused: 'addressRefused',
  address_blocked: 'addressBlocked',
};

/**
 * PT409 names the state that changed in its hint, 22023 the value refused, P0002 an
 * account that does not exist, 42501 a missing permission or a code that is not fresh.
 */
export function subscriberErrorKey(
  error: { code?: string; message?: string; hint?: string | null } | null,
): SubscriberErrorKey {
  switch (error?.code) {
    case 'PT409':
      return CONFLICTS[error.hint ?? ''] ?? 'generic';
    case '22023':
      return REFUSED_VALUES[error.hint ?? ''] ?? 'generic';
    case 'P0002':
      return 'notFound';
    case '42501':
      return error.message?.includes('fresh two-factor') ? 'freshCode' : 'generic';
    default:
      return 'generic';
  }
}

export const SEARCH_MIN = 3;
export const SEARCH_MAX = 100;

/** The search typed in the address, trimmed; empty means "the newest". */
export function readSearch(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, SEARCH_MAX) : '';
}

/** A search the database would refuse as too short. */
export const isShortSearch = (query: string) => query.length > 0 && query.length < SEARCH_MIN;

/** An account's id in the address: a UUID, or nothing. */
export function readUserId(value: unknown): string | null {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
    ? value
    : null;
}

type Person = { id: string; username: string | null; email: string };

export type SubscriberProfile = {
  account: Person & {
    avatar_path: string | null;
    created_at: string;
    last_sign_in_at: string | null;
    referral_code: string;
    two_factor: boolean;
    roles: string[];
  };
  kyc: {
    status: string;
    reason: string | null;
    full_name: string | null;
    country: string | null;
    document_type: string | null;
    submitted_at: string | null;
  };
  suspensions: {
    id: number;
    reason: string;
    ends_at: string | null;
    created_at: string;
    created_by: string | null;
    lifted_at: string | null;
    lift_reason: string | null;
    lifted_by: string | null;
    active: boolean;
  }[];
  withdrawal_controls: {
    paused: boolean;
    address_locked: boolean;
    reason: string;
    updated_at: string;
  } | null;
  /** Exact text amounts, never numbers. */
  balances: Record<'available' | 'in_trades' | 'pending_withdrawal' | 'pending_rewards', string>;
  history: {
    id: number;
    created_at: string;
    type: string;
    category: string;
    account: string;
    amount: string;
    reference_type: string | null;
    reference_id: string | null;
  }[];
  trades: {
    id: number;
    trade_id: number;
    code: string;
    instrument: string;
    phase: string;
    amount: string;
    status: string;
    source: string;
    joined_at: string;
    result_percent: string | null;
    net: string | null;
  }[];
  deposits: {
    id: number;
    amount: string | null;
    currency: string;
    status: string;
    hold_reason: string | null;
    tx_hash: string | null;
    created_at: string;
  }[];
  withdrawals: {
    id: number;
    amount: string;
    fee: string;
    net: string;
    status: string;
    address: string;
    tx_hash: string | null;
    created_at: string;
  }[];
  deposit_address: string | null;
  withdrawal_addresses: { address: string; status: string; created_at: string }[];
  referrer: Person | null;
  referees: (Person & { created_at: string })[];
  referee_count: number;
  second_generation_count: number;
  flags: {
    same_id_number: Person[];
    same_withdrawal_address: (Person & { address: string })[];
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const LISTS = [
  'suspensions',
  'history',
  'trades',
  'deposits',
  'withdrawals',
  'withdrawal_addresses',
  'referees',
] as const;

/**
 * The profile as the database built it. The shape is checked where the screen relies on
 * it; a document that does not fit is treated as not loaded rather than shown half.
 */
export function readProfile(value: unknown): SubscriberProfile | null {
  if (!isRecord(value) || !isRecord(value.account) || !isRecord(value.kyc)) return null;
  if (typeof value.account.id !== 'string' || typeof value.account.email !== 'string') return null;
  if (!isRecord(value.balances) || !isRecord(value.flags)) return null;
  const balances = value.balances;
  if (
    !['available', 'in_trades', 'pending_withdrawal', 'pending_rewards'].every(
      (key) => typeof balances[key] === 'string',
    )
  ) {
    return null;
  }
  if (!LISTS.every((key) => Array.isArray(value[key]))) return null;
  if (
    !Array.isArray(value.flags.same_id_number) ||
    !Array.isArray(value.flags.same_withdrawal_address)
  ) {
    return null;
  }
  return value as unknown as SubscriberProfile;
}

/** What admin_account_standing returns: freeze state, sessions, scope per suspension, past actions. */
/** The subscriber's approved withdrawal address, as the admin's profile shows it (part 3). */
export type WithdrawalAddress = {
  address: string;
  approved_at: string;
  frozen_until: string | null;
  set_by_admin: boolean;
  locked: boolean;
};

export function readWithdrawalAddress(value: unknown): WithdrawalAddress | null {
  if (!isRecord(value) || typeof value.address !== 'string') return null;
  if (typeof value.approved_at !== 'string' || typeof value.set_by_admin !== 'boolean') return null;
  if (typeof value.locked !== 'boolean') return null;
  if (value.frozen_until !== null && typeof value.frozen_until !== 'string') return null;
  return value as unknown as WithdrawalAddress;
}

export type AccountStanding = {
  frozen: boolean;
  sessions: number;
  /** The security picture (admin powers 2); absent from an older database. */
  two_factor_apps?: number;
  passkeys?: number;
  /** What else opens the account; the wallet's address is shortened. */
  linked?: { google: string[]; wallet: string | null; password: boolean; email_code: boolean };
  /** ISO time until withdrawals are held after a security change, or null. */
  withdrawals_held_until?: string | null;
  scopes: Record<string, 'trading' | 'full'>;
  actions: {
    id: number;
    /** The page knows the names of admin_account_actions; others are shown as they are. */
    action: string;
    reason: string;
    created_at: string;
    created_by: string | null;
  }[];
};

/** The standing as the database built it, or null when it does not fit (the rest still shows). */
export function readStanding(value: unknown): AccountStanding | null {
  if (!isRecord(value) || typeof value.frozen !== 'boolean') return null;
  if (typeof value.sessions !== 'number' || !isRecord(value.scopes)) return null;
  if (!Array.isArray(value.actions)) return null;
  // The newer fields are optional: one of the wrong type is dropped, not a reason to hide the page.
  const keep = (key: string, ok: (v: unknown) => boolean) => {
    if (key in value && !ok(value[key])) delete value[key];
  };
  keep('two_factor_apps', (v) => typeof v === 'number');
  keep('passkeys', (v) => typeof v === 'number');
  keep(
    'linked',
    (v) =>
      isRecord(v) &&
      Array.isArray(v.google) &&
      v.google.every((email) => typeof email === 'string') &&
      (v.wallet === null || typeof v.wallet === 'string') &&
      typeof v.password === 'boolean' &&
      typeof v.email_code === 'boolean',
  );
  keep('withdrawals_held_until', (v) => v === null || typeof v === 'string');
  return value as unknown as AccountStanding;
}

/** The suspension in force, if any. */
export const activeSuspension = (profile: SubscriberProfile) =>
  profile.suspensions.find((suspension) => suspension.active) ?? null;

export const FLAG_KINDS = [
  'shared_device',
  'many_devices',
  'referral_same_device',
  'shared_network',
] as const;
export type FlagKind = (typeof FLAG_KINDS)[number];

/** What admin_subscriber_devices returns (task 1.9d). Flags never block anything. */
export type DeviceReport = {
  devices: {
    id: number;
    first_seen_at: string;
    last_seen_at: string;
    country: string | null;
    ip: string | null;
    fingerprint: string | null;
    others: (Person & { last_seen_at: string })[];
  }[];
  networks: { ip: string; accounts: number }[];
  flags: {
    kind: FlagKind;
    /** The device id or the IP address; empty for many_devices. */
    subject: string;
    count?: number;
    accounts: Person[];
    review: { reason: string; reviewed_at: string; reviewed_by: string } | null;
  }[];
};

/** The device report as the database built it, or null when it does not fit. */
export function readDeviceReport(value: unknown): DeviceReport | null {
  if (!isRecord(value)) return null;
  if (!Array.isArray(value.devices) || !Array.isArray(value.networks)) return null;
  if (!Array.isArray(value.flags)) return null;
  const kinds: readonly string[] = FLAG_KINDS;
  if (!value.flags.every((flag) => isRecord(flag) && kinds.includes(String(flag.kind))))
    return null;
  return value as unknown as DeviceReport;
}
