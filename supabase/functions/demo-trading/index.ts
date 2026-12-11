/**
 * Personal demo trading orders (redesign steps 9b-1 and 9b-2). The signed-in person's
 * browser calls this function to open or close a demo position, or to place a pending
 * (limit or stop) order. The price is read here, on the server, from Binance's public market
 * data; the browser never sends one. The database then checks every limit
 * (public.demo_open_position, public.demo_close_position, public.demo_place_order), which
 * only service_role may call. Virtual money only.
 *
 * The gateway checks the person's token (verify_jwt); this function asks Supabase Auth who
 * it belongs to. SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided
 * by Supabase.
 */
import { demoErrorOf, fetchPrice, parseCommand, rpcFor } from '../_shared/demo-market.ts';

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

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return answer({ error: 'bad_input' }, 405);
  try {
    const person = await personOf(request);
    if (!person) return answer({ error: 'signed_out' }, 401);

    let command;
    try {
      command = parseCommand(await request.json());
    } catch {
      return answer({ error: 'bad_input' }, 400);
    }

    let price: string;
    try {
      price = await fetchPrice(fetch, command.symbol);
    } catch (error) {
      console.error('Demo price unavailable', error);
      return answer({ error: 'price_unavailable' }, 503);
    }

    const { name, args } = rpcFor(command, person, price);
    const key = required('SUPABASE_SERVICE_ROLE_KEY');
    const response = await fetch(`${required('SUPABASE_URL')}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = demoErrorOf(body);
      if (error === 'failed') console.error('Demo order failed', body);
      return answer({ error }, error === 'failed' ? 500 : 409);
    }
    return answer({ id: body, price });
  } catch (error) {
    console.error('Demo trading failed', error);
    return answer({ error: 'failed' }, 500);
  }
});
