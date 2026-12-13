/**
 * Personal trading orders with real money (redesign steps 5b-3 and 5b-4). The signed-in
 * person's browser calls this function to open or close a position, or to place a pending
 * order. Both prices are read here, on the server: Binance and the second source the owner
 * picked. The browser never sends a price. The database (public.house_open_position,
 * public.house_close_position, public.house_place_order, which only service_role may call)
 * agrees the two prices, keeps them as evidence and checks every limit. Cancelling an order
 * needs no price: the browser calls public.cancel_my_house_order directly.
 *
 * The gateway checks the person's token (verify_jwt); this function asks Supabase Auth who
 * it belongs to. SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided
 * by Supabase.
 */
import { fetchSourcePrices, isSecondSource } from '../_shared/house-prices.ts';
import { houseErrorOf, houseRpcFor, parseHouseCommand } from '../_shared/house-trading.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

// The token travels in a header, never in a cookie, so any origin may ask.
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** The signed-in person behind the request's token, or null. */
async function personOf(request: Request): Promise<string | null> {
  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return null;
  const response = await fetch(`${required('SUPABASE_URL')}/auth/v1/user`, {
    headers: { apikey: required('SUPABASE_ANON_KEY'), authorization },
  });
  if (!response.ok) return null;
  const user = (await response.json()) as { id?: unknown };
  return typeof user.id === 'string' ? user.id : null;
}

/** Calls a database function as service_role; returns the response's status and body. */
async function rpc(name: string, args: Record<string, unknown>) {
  const key = required('SUPABASE_SERVICE_ROLE_KEY');
  const response = await fetch(`${required('SUPABASE_URL')}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  const body: unknown = await response.json().catch(() => null);
  return { ok: response.ok, body };
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return answer({ error: 'bad_input' }, 405);
  try {
    const person = await personOf(request);
    if (!person) return answer({ error: 'signed_out' }, 401);

    let command;
    try {
      command = parseHouseCommand(await request.json());
    } catch {
      return answer({ error: 'bad_input' }, 400);
    }

    const source = await rpc('house_second_source', {});
    const second = source.ok && isSecondSource(source.body) ? source.body : null;
    const { prices, errors } = await fetchSourcePrices(fetch, command.symbol, second);
    if (errors.length > 0) console.error('House price source failed', errors);

    const { name, args } = houseRpcFor(command, person, prices);
    const result = await rpc(name, args);
    if (!result.ok) {
      const error = houseErrorOf(result.body);
      if (error === 'failed') console.error('House order failed', result.body);
      return answer({ error }, error === 'failed' ? 500 : 409);
    }
    return answer({ id: result.body });
  } catch (error) {
    console.error('House trading failed', error);
    return answer({ error: 'failed' }, 500);
  }
});
