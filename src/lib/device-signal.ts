/**
 * Signs what the server saw of a browser (task 1.9d), so the database records it only as
 * the server saw it. Used by src/proxy.ts only: the key never reaches a browser. The
 * database checks the same signature (public.record_device_signal in
 * supabase/migrations/20261217100000_devices.sql).
 */

/** The key: 64 hex digits, the same value as `device_signing_key` in the database's Vault. */
export const readSigningKey = (value: string | undefined): string | null =>
  value && /^[0-9a-f]{64}$/.test(value) ? value : null;

export type DeviceSignal = {
  userId: string;
  device: string;
  fingerprint: string | null;
  ip: string | null;
  country: string | null;
  /** Unix seconds. The database accepts 5 minutes either side of its clock. */
  issuedAt: number;
};

/** The text that is signed, in the order the database rebuilds it. */
export const signedText = (signal: DeviceSignal) =>
  [
    'v1',
    signal.userId,
    signal.device,
    signal.fingerprint ?? '',
    signal.ip ?? '',
    signal.country ?? '',
    String(signal.issuedAt),
  ].join('|');

/** HMAC-SHA256 of the signed text, as lowercase hex. */
export async function signDeviceSignal(key: string, signal: DeviceSignal): Promise<string> {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(signedText(signal)));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}
