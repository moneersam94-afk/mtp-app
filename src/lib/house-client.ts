import { supabaseBrowser } from '@/lib/supabase/browser';
import type { HouseAction, HouseDesk, HouseSymbol } from './house';
import { verifiedQuote } from './house';
import { houseErrors, type HouseError } from '../../supabase/functions/_shared/house-trading';

export type Refusal = HouseError | 'order_closed' | 'not_latest' | 'uncertain';

function known(value: unknown): value is HouseError {
  return typeof value === 'string' && (houseErrors as readonly string[]).includes(value);
}

export async function loadDesk(cursor?: { p_before_position: number; p_before_order: number }) {
  const { data, error } = await supabaseBrowser()
    .rpc('get_my_house_desk', cursor ?? {})
    .abortSignal(AbortSignal.timeout(15000));
  if (error || !data) throw Error('desk');
  const desk = data as unknown as HouseDesk;
  if (
    !desk.markets.length ||
    ![...desk.orders, ...desk.positions].every((row) => Number.isSafeInteger(row.id))
  )
    throw Error('desk');
  return desk;
}

export async function loadQuote(symbol: HouseSymbol, spread: string | null) {
  const start = Date.now();
  const { data, error } = await supabaseBrowser().functions.invoke('house-trading', {
    body: { action: 'quote', symbol },
    timeout: 10000,
  });
  return error ? null : verifiedQuote(data?.quote, spread, Date.now() - start);
}

export async function sendHouse(action: HouseAction, account: string): Promise<Refusal | null> {
  const client = supabaseBrowser();
  if ('requestId' in action) {
    try {
      const { data, error } = await client.functions.invoke('house-trading', {
        body: { ...action, account },
        timeout: 30000,
      });
      if (!error && Number.isSafeInteger(data?.id) && data.id > 0) return null;
      const response = error?.context;
      if (response instanceof Response && response.status < 500) {
        const reply = await response.json().catch(() => null);
        if (known(reply?.error)) return reply.error;
        if (response.status === 401) return 'signed_out';
      }
    } catch {
      /* The transaction may already have committed. */
    }
    return 'uncertain';
  }
  const query =
    action.action === 'accept'
      ? client.rpc('accept_house_disclosure', { p_version: action.version })
      : action.action === 'cancel'
        ? client.rpc('cancel_my_house_order', { p_order: action.order })
        : client.rpc('set_my_house_position_levels', {
            p_position: action.position,
            p_stop_loss: action.stopLoss ?? '',
            p_take_profit: action.takeProfit ?? '',
          });
  const { error } = await query.abortSignal(AbortSignal.timeout(15000));
  if (!error) return null;
  if (error.hint === 'not_latest' || error.hint === 'order_closed' || known(error.hint))
    return error.hint;
  return error.code === '22023' ? 'bad_input' : 'failed';
}
