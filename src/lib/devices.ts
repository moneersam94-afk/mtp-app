/**
 * Device signals (task 1.9d): what the app reads from a request to record that an account
 * was seen on a browser. The database checks every value again
 * (supabase/migrations/20261217100000_devices.sql) and keeps the device id only as a hash.
 */

/** A random id for this browser, httpOnly: the page's scripts cannot read or change it. */
export const DEVICE_COOKIE = 'mtp-device';
/** Kept 2 years, as approved for task 1.9d. */
export const DEVICE_COOKIE_MAX_AGE = 2 * 365 * 24 * 60 * 60;
/** The browser's light fingerprint, written by the page (it is computed there). */
export const FINGERPRINT_COOKIE = 'mtp-fp';
export const FINGERPRINT_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
/** Which account was last recorded on this browser, and on which UTC day. */
export const DEVICE_SEEN_COOKIE = 'mtp-device-seen';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEX_64 = /^[0-9a-f]{64}$/;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6 = /^[0-9a-f:]{2,39}$/i;

/** The device id from its cookie, or null when there is none or it is not one we made. */
export const readDeviceId = (value: string | undefined): string | null =>
  value && UUID_V4.test(value) ? value : null;

/** The fingerprint from its cookie: 64 lowercase hex digits, or null. */
export const readFingerprint = (value: string | undefined): string | null =>
  value && HEX_64.test(value) ? value : null;

/**
 * The visitor's IP address as the host saw it. On Vercel, x-real-ip is set by the platform
 * and overwrites anything the visitor sends. Elsewhere (local) there is none.
 */
export function clientAddress(headers: Headers): string | null {
  const value = headers.get('x-real-ip')?.trim() ?? '';
  return IPV4.test(value) || (value.includes(':') && IPV6.test(value)) ? value : null;
}

/** The visitor's country as the host's network found it (Vercel), or null. */
export function clientCountry(headers: Headers): string | null {
  const value = headers.get('x-vercel-ip-country')?.trim().toUpperCase() ?? '';
  return /^[A-Z]{2}$/.test(value) && value !== 'XX' ? value : null;
}

/** The value of the "seen" cookie for an account on a UTC day. */
export const seenMark = (userId: string, now: Date) =>
  `${userId}:${now.toISOString().slice(0, 10)}`;

/** The parts of a browser the fingerprint is made of. Nothing that identifies a person. */
export type FingerprintParts = {
  screen: string;
  colorDepth: number;
  pixelRatio: number;
  timeZone: string;
  languages: readonly string[];
  platform: string;
  cores: number;
  memory: number;
  touchPoints: number;
};

/** One fixed text for the parts, so the same browser always hashes the same. */
export function fingerprintSource(parts: FingerprintParts): string {
  return [
    `screen=${parts.screen}`,
    `depth=${parts.colorDepth}`,
    `ratio=${parts.pixelRatio}`,
    `zone=${parts.timeZone}`,
    `languages=${parts.languages.join(',')}`,
    `platform=${parts.platform}`,
    `cores=${parts.cores}`,
    `memory=${parts.memory}`,
    `touch=${parts.touchPoints}`,
  ].join('|');
}

/** Bytes as lowercase hex, the form the fingerprint cookie and the database expect. */
export const toHex = (bytes: ArrayBuffer | Uint8Array) =>
  Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
