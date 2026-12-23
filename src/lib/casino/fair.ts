// The casino's provably fair outcomes (docs/rules/casino.md §3). The database computes every
// real round with the same formulas (private.casino_* in the casino foundation migration);
// this copy lets a player check a round in their own browser. The tests hold both to the
// same vectors. Everything after the HMAC is integer arithmetic, so no float can round a
// result differently here and there.

/** 2^52: the draw is the first 52 bits of the HMAC, so it is below this. */
export const DRAW_RANGE = 2n ** 52n;

/** Crown Roll has 10,000 equally likely results, 0.00 to 99.99, kept as hundredths. */
export const ROLL_OUTCOMES = 10_000;

const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** SHA-256 of the text, in hex: what the server shows before the seed is revealed. */
export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

/** HMAC-SHA256 keyed with the server seed, over "client seed:nonce", in hex. */
export async function roundHmacHex(
  serverSeed: string,
  clientSeed: string,
  nonce: bigint | number,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(serverSeed),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return hex(
    await crypto.subtle.sign('HMAC', key, encoder.encode(`${clientSeed}:${BigInt(nonce)}`)),
  );
}

/** The round's draw: the first 52 bits (13 hex digits) of its HMAC. */
export function drawFromHmac(hmacHex: string): bigint {
  return BigInt(`0x${hmacHex.slice(0, 13)}`);
}

export async function draw(
  serverSeed: string,
  clientSeed: string,
  nonce: bigint | number,
): Promise<bigint> {
  return drawFromHmac(await roundHmacHex(serverSeed, clientSeed, nonce));
}

/** A decimal string such as "5" or "2.375" as numerator / 10^decimals. */
function fraction(value: string): [bigint, bigint] {
  const match = /^(0|[1-9][0-9]*)(?:\.([0-9]{1,6}))?$/.exec(value);
  if (!match) throw new Error(`Not a decimal: ${value}`);
  const decimals = match[2] ?? '';
  return [BigInt(match[1] + decimals), 10n ** BigInt(decimals.length)];
}

/** Crown Roll: the result in hundredths, 0 to 9999 (shown as 0.00 to 99.99). */
export function rollResult(d: bigint): number {
  return Number((d * BigInt(ROLL_OUTCOMES)) / DRAW_RANGE);
}

/** Royal Wheel: the segment that comes up, 0 to segments - 1. */
export function wheelSegment(d: bigint, segments: number): number {
  if (!Number.isInteger(segments) || segments < 2)
    throw new Error('A wheel needs at least two segments');
  return Number((d * BigInt(segments)) / DRAW_RANGE);
}

/**
 * Crown Rise: where the rise stops, (1 - E) / (1 - r), in hundredths rounded down (shown with
 * two decimals). The house edge is a percent, as in the settings ("5" is 5%).
 */
export function riseStopHundredths(d: bigint, houseEdgePercent: string): bigint {
  const [edge, edgeScale] = fraction(houseEdgePercent);
  return ((100n * edgeScale - edge) * DRAW_RANGE) / (edgeScale * (DRAW_RANGE - d));
}

/** Crown Rise wins when the exact stop point, before any rounding, reaches the target. */
export function riseWins(d: bigint, houseEdgePercent: string, target: string): boolean {
  const [edge, edgeScale] = fraction(houseEdgePercent);
  const [goal, goalScale] = fraction(target);
  return (
    (100n * edgeScale - edge) * DRAW_RANGE * goalScale >= goal * 100n * edgeScale * (DRAW_RANGE - d)
  );
}
