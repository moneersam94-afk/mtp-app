import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

const PROOF = 'x-k4t-edge-proof';
const ADDRESS = 'x-k4t-edge-address';
const COUNTRY = 'x-k4t-edge-country';
const SECRET = /^[0-9a-f]{64}$/;

export type RequestNetwork = { ip: string | null; country: string | null };

function validAddress(value: string | null): string | null {
  // No CIDR, port, zone identifier or list of addresses can reach Postgres inet.
  return value && /^[0-9a-f:.]+$/i.test(value) && isIP(value) !== 0 ? value : null;
}

function validCountry(value: string | null): string | null {
  const code = value?.toUpperCase() ?? '';
  return /^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'ZZ' ? code : null;
}

/**
 * Used only by the server's Node.js proxy. Cloudflare replaces all three private headers
 * from its own connection metadata. Direct requests can supply them too, so use them only
 * when the proof matches. Consume the headers before Next.js forwards the request internally.
 */
export function takeRequestNetwork(
  headers: Headers,
  proxySecret: string | undefined,
  onVercel: boolean,
): RequestNetwork {
  const proof = headers.get(PROOF);
  const address = headers.get(ADDRESS);
  const country = headers.get(COUNTRY);
  headers.delete(PROOF);
  headers.delete(ADDRESS);
  headers.delete(COUNTRY);

  if (
    onVercel &&
    proxySecret &&
    SECRET.test(proxySecret) &&
    proof &&
    SECRET.test(proof) &&
    timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(proxySecret, 'hex'))
  ) {
    return { ip: validAddress(address), country: validCountry(country) };
  }

  // Vercel supplies these headers itself for direct requests. Local requests have no
  // trusted network metadata. Never accept a visitor's arbitrary forwarded headers.
  return onVercel
    ? {
        ip: validAddress(headers.get('x-real-ip')),
        country: validCountry(headers.get('x-vercel-ip-country')),
      }
    : { ip: null, country: null };
}
