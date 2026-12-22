import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { isPositiveDecimal } from '@/lib/admin/trades';

/** What a subscriber is told when the database refuses a withdrawal or an address. */
export type WithdrawErrorKey =
  | 'fresh_code'
  | 'address_format'
  | 'address_refused'
  | 'address_blocked'
  | 'address_locked'
  | 'address_pending'
  | 'same_address'
  | 'too_many_requests'
  | 'paused'
  | 'user_paused'
  | 'kyc'
  | 'no_address'
  | 'frozen'
  | 'security_hold'
  | 'below_min'
  | 'daily_count'
  | 'daily_amount'
  | 'balance'
  | 'not_cancellable'
  | 'not_open'
  | 'review_changed'
  | 'notAvailable'
  | 'amount'
  | 'generic';

const HINTS = new Set<WithdrawErrorKey>([
  'fresh_code',
  'address_format',
  'address_refused',
  'address_blocked',
  'address_locked',
  'address_pending',
  'same_address',
  'too_many_requests',
  'paused',
  'user_paused',
  'kyc',
  'no_address',
  'frozen',
  'security_hold',
  'below_min',
  'daily_count',
  'daily_amount',
  'balance',
  'not_cancellable',
  'not_open',
  'review_changed',
]);

/**
 * The database names each refusal in the error's hint
 * (supabase/migrations/..._withdrawal_requests.sql). Without one: PT503 is a closed feature,
 * 22023 a value it does not accept.
 */
export function withdrawErrorKey(
  error: { code?: string; hint?: string | null } | null,
): WithdrawErrorKey {
  const hint = error?.hint as WithdrawErrorKey | undefined;
  if (hint && HINTS.has(hint)) return hint;
  if (error?.code === 'PT503') return 'notAvailable';
  if (error?.code === '22023') return 'amount';
  return 'generic';
}

/** An amount the database accepts: above zero, at most six decimals. */
export const isWithdrawAmount = (value: string) => isPositiveDecimal(value.trim(), 6);

export type AddressCheck = 'ok' | 'format' | 'checksum';

/**
 * An address as typed: 0x and 40 hexadecimal characters. When it mixes upper and lower case,
 * the case is an EIP-55 checksum, and a typo in it is caught here before anything is asked.
 * All lower or all upper case carries no checksum and is accepted as is.
 */
export function checkAddress(value: string): AddressCheck {
  const address = value.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return 'format';
  const body = address.slice(2);
  if (body === body.toLowerCase() || body === body.toUpperCase()) return 'ok';
  return toChecksum(body.toLowerCase()) === address ? 'ok' : 'checksum';
}

/** The EIP-55 spelling of an address, the way wallets and BscScan show it. */
export function toChecksum(lowercaseBody: string): string {
  const hash = bytesToHex(keccak_256(utf8ToBytes(lowercaseBody)));
  let out = '0x';
  for (let i = 0; i < lowercaseBody.length; i += 1) {
    const char = lowercaseBody[i]!;
    out += parseInt(hash[i]!, 16) >= 8 ? char.toUpperCase() : char;
  }
  return out;
}

/** The reasons the database writes when a withdrawal ends, as the screen names them. */
const END_REASONS: Record<string, 'byYou' | 'codeExpired' | 'tooManyCodes'> = {
  'Cancelled by the user': 'byYou',
  'The email code expired': 'codeExpired',
  'Too many wrong email codes': 'tooManyCodes',
};

export const endReasonKey = (reason: string | null) => (reason && END_REASONS[reason]) || null;

/** What a confirm_email_code answer means for the screen. */
export type CodeAnswer = 'confirmed' | 'wrong' | 'expired' | 'locked';
export const isCodeAnswer = (value: unknown): value is CodeAnswer =>
  value === 'confirmed' || value === 'wrong' || value === 'expired' || value === 'locked';
