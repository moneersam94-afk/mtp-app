/**
 * The chain watcher (task 1.3): a Supabase Edge Function called every minute by the
 * database's scheduler (supabase/migrations/20261206100100_chain_watcher_schedule.sql).
 * The work itself is in ../_shared/watcher.ts, which is tested; this file only connects it
 * to the database and the two RPC providers.
 *
 * Secrets, set by the owner in the Supabase dashboard (Edge Functions → Secrets), never in
 * the repository:
 *   CHAIN_WATCHER_TOKEN  a long random value, also stored in Vault as chain_watcher_token
 *   BSC_RPC_PRIMARY      the first read-only BNB Smart Chain RPC URL
 *   BSC_RPC_SECONDARY    a second one, from a different provider
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
 */
import { runWatcher, type WatcherStore } from '../_shared/watcher.ts';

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

const store: WatcherStore = {
  cursor: async () => {
    const value = await call<number | string | null>('watcher_cursor', {});
    return value === null ? null : BigInt(String(value));
  },
  addresses: () => call<string[]>('watcher_addresses', {}),
  record: async (deposit) => {
    await call('record_deposit', {
      p_provider: 'self',
      p_payment_id: deposit.id,
      p_address: deposit.to,
      p_currency: 'usdt_bep20',
      p_amount: deposit.amount,
      p_fee: '0',
      p_tx_hash: deposit.txHash,
    });
  },
  advance: (from, to) =>
    call<boolean>('watcher_advance', { p_from: from.toString(), p_to: to.toString() }),
};

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const token = Deno.env.get('CHAIN_WATCHER_TOKEN') ?? '';
  const given = request.headers.get('x-watcher-token') ?? '';
  if (token.length < 32 || !sameText(given, token)) {
    return new Response('Unauthorized', { status: 401 });
  }
  try {
    const result = await runWatcher({
      store,
      primaryRpc: required('BSC_RPC_PRIMARY'),
      secondaryRpc: required('BSC_RPC_SECONDARY'),
    });
    if (result.disputed.length > 0) console.error('Disputed deposits', result.disputed);
    return Response.json(result);
  } catch (error) {
    console.error('Chain watcher failed', error);
    return Response.json({ error: String(error) }, { status: 500 });
  }
});
