/**
 * The personal trading engine with real money (redesign steps 5b-2 and 5b-4): a Supabase Edge
 * Function called every minute by the database's scheduler (private.run_house_market). For
 * each watched instrument it reads Binance and the second source the owner picked, on the
 * server: the latest prices with their exchange times, and the closed one-minute candles. It
 * hands them to public.house_apply_market. The database decides whether the prices are fresh
 * and agree, logs outages, alerts the owner, and fills stops, targets, stop-outs and pending
 * orders where both sources reached the level in the same minute.
 *
 * Secrets, set by the owner in the Supabase dashboard (Edge Functions → Secrets):
 *   HOUSE_MARKET_TOKEN  a long random value, also stored in Vault as house_market_token
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
 */
import {
  runHouseMarket,
  type HouseMarketStore,
  type WatchedSymbol,
} from '../_shared/house-prices.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Calls a database function through the API as service_role. */
async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const key = required('SUPABASE_SERVICE_ROLE_KEY');
  const response = await fetch(`${required('SUPABASE_URL')}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

const store: HouseMarketStore = {
  symbols: () => call<WatchedSymbol[]>('house_market_symbols', {}),
  apply: (symbol, prices, candles) =>
    call<string>('house_apply_market', { p_symbol: symbol, p_prices: prices, p_candles: candles }),
};

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const token = Deno.env.get('HOUSE_MARKET_TOKEN') ?? '';
  const given = request.headers.get('x-market-token') ?? '';
  if (token.length < 32 || !sameText(given, token)) {
    return new Response('Unauthorized', { status: 401 });
  }
  try {
    const run = await runHouseMarket({ store, fetch, now: () => Date.now() });
    if (run.failed.length > 0) console.error('House market failures', run.failed);
    return Response.json(run);
  } catch (error) {
    console.error('House market failed', error);
    return Response.json({ error: String(error) }, { status: 500 });
  }
});
