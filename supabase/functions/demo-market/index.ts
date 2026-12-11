/**
 * The demo trading engine (redesign step 9b-1): a Supabase Edge Function called every minute
 * by the database's scheduler (private.run_demo_market). It reads Binance's public prices and
 * one-minute candles on the server and hands them to public.demo_apply_market, which closes
 * the demo positions whose stop-loss, take-profit or stop-out was reached. Virtual money only.
 *
 * Secrets, set by the owner in the Supabase dashboard (Edge Functions → Secrets):
 *   DEMO_MARKET_TOKEN  a long random value, also stored in Vault as demo_market_token
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
 */
import { runDemoMarket, type MarketStore } from '../_shared/demo-market.ts';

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

const store: MarketStore = {
  symbols: () => call<string[]>('demo_market_symbols', {}),
  apply: (symbol, price, candles) =>
    call<number>('demo_apply_market', { p_symbol: symbol, p_price: price, p_candles: candles }),
};

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const token = Deno.env.get('DEMO_MARKET_TOKEN') ?? '';
  const given = request.headers.get('x-market-token') ?? '';
  if (token.length < 32 || !sameText(given, token)) {
    return new Response('Unauthorized', { status: 401 });
  }
  try {
    const run = await runDemoMarket({ store, fetch, now: () => Date.now() });
    if (run.failed.length > 0) console.error('Demo market failures', run.failed);
    return Response.json(run);
  } catch (error) {
    console.error('Demo market failed', error);
    return Response.json({ error: String(error) }, { status: 500 });
  }
});
