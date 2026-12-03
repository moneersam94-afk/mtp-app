/**
 * NOWPayments notifications (IPN), the part that does not depend on how addresses are
 * created (task 1.3). Plain TypeScript with Web Crypto only, so the same file runs in the
 * Supabase Edge Function (Deno) that will receive the notifications and in the tests (Node).
 *
 * Source: the NOWPayments API documentation, "Instant Payments Notifications"
 * (documenter.getpostman.com/view/7907941/2s93JusNJt), read on 2026-12-03:
 *   - the signature is in the x-nowpayments-sig header;
 *   - it is the HMAC-SHA512, in hex, of the body with its keys sorted, keyed with the IPN
 *     secret from the dashboard.
 */

export const SIGNATURE_HEADER = 'x-nowpayments-sig';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/**
 * The body exactly as NOWPayments signs it, following its own Node.js example: keys sorted
 * at every level. Their example also turns arrays into objects keyed "0", "1"..., and so
 * does this, or a signature over an array would never match.
 */
export function canonicalBody(value: Json): string {
  const sort = (object: { [key: string]: Json } | Json[]): { [key: string]: Json } =>
    Object.keys(object)
      .sort()
      .reduce<{ [key: string]: Json }>((result, key) => {
        const item = (object as { [key: string]: Json })[key] as Json;
        result[key] = item && typeof item === 'object' ? sort(item) : item;
        return result;
      }, {});
  return JSON.stringify(value && typeof value === 'object' ? sort(value) : value);
}

async function hmacSha512Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

/** Compares in constant time, so the comparison leaks nothing about the expected value. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/**
 * True only for a body NOWPayments signed with this secret. Anything else (no secret, no
 * signature, a body that is not a JSON object) is false: nothing is processed before this.
 */
export async function isSignedByNowPayments(
  rawBody: string,
  signature: string | null | undefined,
  secret: string | null | undefined,
): Promise<boolean> {
  if (!secret || !signature || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  let body: Json;
  try {
    body = JSON.parse(rawBody) as Json;
  } catch {
    return false;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const expected = await hmacSha512Hex(secret, canonicalBody(body));
  return sameText(expected, signature.toLowerCase());
}

/**
 * The numbers of the body exactly as they were written. JSON.parse would turn
 * "100.123456789" into a floating-point number; money never goes through one.
 */
export function exactNumbers(rawBody: string): Map<string, string> {
  const numbers = new Map<string, string>();
  JSON.parse(rawBody, function (key, value, context?: { source?: string }) {
    if (typeof value === 'number') {
      if (!context?.source) throw new Error('This runtime cannot read exact numbers');
      numbers.set(key, context.source);
    }
    return value;
  });
  return numbers;
}

/**
 * An amount in USDT with at most six decimals, as the database accepts it. Longer amounts
 * are cut, never rounded up, so the platform never credits more than arrived. Anything that
 * is not a plain positive decimal (an exponent, a sign, letters) is null.
 */
export function toUsdtAmount(text: string | null | undefined): string | null {
  const match = /^(0|[1-9][0-9]{0,13})(?:\.([0-9]+))?$/.exec(text ?? '');
  if (!match) return null;
  const [, whole, fraction = ''] = match;
  const kept = fraction.slice(0, 6).replace(/0+$/, '');
  return kept ? `${whole}.${kept}` : (whole as string);
}

/** Only "finished" means the money is in custody for good. Every other status waits. */
export function isFinalStatus(status: unknown): boolean {
  return status === 'finished';
}
