/**
 * Personal demo trading (redesign step 9b-1): prices read on the server from Binance's
 * public market data, for the two Edge Functions. Nothing here is real money: these prices
 * only fill virtual demo positions. Every value is checked again by the database.
 */

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Binance's market-data host: no account, no key, read only. */
const BINANCE = 'https://data-api.binance.vision/api/v3';

/** The instruments that have a price source here. */
export const demoSymbols = ['BTC/USDT', 'ETH/USDT'] as const;
export type DemoSymbol = (typeof demoSymbols)[number];

export const isDemoSymbol = (value: unknown): value is DemoSymbol =>
  typeof value === 'string' && (demoSymbols as readonly string[]).includes(value);

const pair = (symbol: DemoSymbol) => symbol.replace('/', '');

// A positive decimal with at most 10 decimals, as the database's private.parse_price wants.
const PRICE = /^(0|[1-9][0-9]{0,19})(\.[0-9]{1,10})?$/;

/** Binance's price text, made to fit the database: at most 10 decimals, cut, never rounded up. */
export function priceText(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9]+(\.[0-9]+)?$/.test(value)) {
    throw new Error(`Not a price: ${String(value)}`);
  }
  const [whole = '', fraction = ''] = value.split('.');
  const digits = whole.replace(/^0+(?=[0-9])/, '');
  const cut = fraction.slice(0, 10).replace(/0+$/, '');
  const text = cut ? `${digits}.${cut}` : digits;
  if (!PRICE.test(text) || !/[1-9]/.test(text)) throw new Error(`Not a price: ${value}`);
  return text;
}

/** The latest traded price of an instrument. */
export async function fetchPrice(fetch: Fetch, symbol: DemoSymbol): Promise<string> {
  const response = await fetch(`${BINANCE}/ticker/price?symbol=${pair(symbol)}`, {
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Binance price: HTTP ${response.status}`);
  const body = (await response.json()) as { price?: unknown };
  return priceText(body.price);
}

/** A one-minute candle as the database reads it: its opening time in ms, and four prices. */
export type DemoCandle = { t: number; o: string; h: string; l: string; c: string };

/** A Binance kline row: [open time, open, high, low, close, volume, close time, ...]. */
type KlineRow = [number, string, string, string, string, string, number, ...unknown[]];

/** The candles that have closed by `nowMs`, oldest first. A candle still running is left out. */
export function closedCandles(rows: unknown, nowMs: number): DemoCandle[] {
  if (!Array.isArray(rows)) throw new Error('Binance candles: not a list');
  return (rows as KlineRow[])
    .filter((row) => Array.isArray(row) && typeof row[6] === 'number' && row[6] < nowMs)
    .map(([t, o, h, l, c]) => ({
      t,
      o: priceText(o),
      h: priceText(h),
      l: priceText(l),
      c: priceText(c),
    }))
    .sort((a, b) => a.t - b.t);
}

/** The last few one-minute candles: enough to cover a run that came late. */
export const CANDLES = 5;

export async function fetchCandles(
  fetch: Fetch,
  symbol: DemoSymbol,
  nowMs: number,
): Promise<DemoCandle[]> {
  const query = new URLSearchParams({
    symbol: pair(symbol),
    interval: '1m',
    limit: String(CANDLES),
  });
  const response = await fetch(`${BINANCE}/klines?${query}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Binance candles: HTTP ${response.status}`);
  return closedCandles(await response.json(), nowMs);
}

export type MarketStore = {
  /** The instruments to watch: open for trading, or with open positions. */
  symbols: () => Promise<string[]>;
  /** Hands the latest price and the closed candles to the database. Returns closes made. */
  apply: (symbol: DemoSymbol, price: string, candles: DemoCandle[]) => Promise<number>;
};

export type MarketRun = {
  checked: string[];
  closed: number;
  failed: { symbol: string; error: string }[];
};

/** One run of the engine: each instrument on its own, so one failure does not stop the rest. */
export async function runDemoMarket(options: {
  store: MarketStore;
  fetch: Fetch;
  now: () => number;
}): Promise<MarketRun> {
  const run: MarketRun = { checked: [], closed: 0, failed: [] };
  for (const symbol of await options.store.symbols()) {
    if (!isDemoSymbol(symbol)) {
      run.failed.push({ symbol, error: 'no price source' });
      continue;
    }
    try {
      const [price, candles] = await Promise.all([
        fetchPrice(options.fetch, symbol),
        fetchCandles(options.fetch, symbol, options.now()),
      ]);
      run.closed += await options.store.apply(symbol, price, candles);
      run.checked.push(symbol);
    } catch (error) {
      run.failed.push({ symbol, error: String(error) });
    }
  }
  return run;
}

/** What a person asks the demo-trading function to do. */
export type DemoCommand =
  | {
      action: 'open';
      symbol: DemoSymbol;
      side: 'buy' | 'sell';
      margin: string;
      leverage: number;
      stopLoss: string | null;
      takeProfit: string | null;
      requestId: string;
      /** The competition whose account trades (step 9c-1); null for the personal account. */
      competition: number | null;
    }
  | {
      action: 'place';
      symbol: DemoSymbol;
      side: 'buy' | 'sell';
      orderType: 'limit' | 'stop';
      level: string;
      margin: string;
      leverage: number;
      stopLoss: string | null;
      takeProfit: string | null;
      requestId: string;
      competition: number | null;
    }
  | { action: 'close'; symbol: DemoSymbol; position: number; percent: string; requestId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECIMAL = /^[0-9]{1,20}(\.[0-9]{1,10})?$/;

const optionalDecimal = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !DECIMAL.test(value)) throw new Error('bad_input');
  return value;
};

// A competition's id, or null for the personal account.
const optionalId = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error('bad_input');
  }
  return value;
};

/**
 * Reads a request body into a command, or throws "bad_input". Only the shape is checked
 * here; the limits are the database's.
 */
export function parseCommand(body: unknown): DemoCommand {
  if (typeof body !== 'object' || body === null) throw new Error('bad_input');
  const input = body as Record<string, unknown>;
  if (!isDemoSymbol(input.symbol)) throw new Error('bad_input');
  if (typeof input.requestId !== 'string' || !UUID.test(input.requestId))
    throw new Error('bad_input');
  if (input.action === 'open' || input.action === 'place') {
    if (input.side !== 'buy' && input.side !== 'sell') throw new Error('bad_input');
    if (typeof input.margin !== 'string' || !DECIMAL.test(input.margin))
      throw new Error('bad_input');
    if (typeof input.leverage !== 'number' || !Number.isInteger(input.leverage)) {
      throw new Error('bad_input');
    }
    const side: 'buy' | 'sell' = input.side;
    const order = {
      symbol: input.symbol,
      side,
      margin: input.margin,
      leverage: input.leverage,
      stopLoss: optionalDecimal(input.stopLoss),
      takeProfit: optionalDecimal(input.takeProfit),
      requestId: input.requestId,
      competition: optionalId(input.competition),
    };
    if (input.action === 'open') return { action: 'open', ...order };
    if (input.orderType !== 'limit' && input.orderType !== 'stop') throw new Error('bad_input');
    if (typeof input.level !== 'string' || !DECIMAL.test(input.level)) throw new Error('bad_input');
    return { action: 'place', orderType: input.orderType, level: input.level, ...order };
  }
  if (input.action === 'close') {
    if (typeof input.position !== 'number' || !Number.isSafeInteger(input.position)) {
      throw new Error('bad_input');
    }
    if (typeof input.percent !== 'string' || !DECIMAL.test(input.percent)) {
      throw new Error('bad_input');
    }
    return {
      action: 'close',
      symbol: input.symbol,
      position: input.position,
      percent: input.percent,
      requestId: input.requestId,
    };
  }
  throw new Error('bad_input');
}

/** The database function and its arguments for a command at a price read on the server. */
export function rpcFor(
  command: DemoCommand,
  userId: string,
  price: string,
): { name: string; args: Record<string, unknown> } {
  if (command.action === 'open') {
    return {
      name: 'demo_open_position',
      args: {
        p_user: userId,
        p_symbol: command.symbol,
        p_side: command.side,
        p_margin: command.margin,
        p_leverage: command.leverage,
        p_stop_loss: command.stopLoss,
        p_take_profit: command.takeProfit,
        p_price: price,
        p_request_id: command.requestId,
        p_competition: command.competition,
      },
    };
  }
  if (command.action === 'place') {
    return {
      name: 'demo_place_order',
      args: {
        p_user: userId,
        p_symbol: command.symbol,
        p_side: command.side,
        p_order_type: command.orderType,
        p_level: command.level,
        p_margin: command.margin,
        p_leverage: command.leverage,
        p_stop_loss: command.stopLoss,
        p_take_profit: command.takeProfit,
        p_price: price,
        p_request_id: command.requestId,
        p_competition: command.competition,
      },
    };
  }
  return {
    name: 'demo_close_position',
    args: {
      p_user: userId,
      p_position: command.position,
      p_symbol: command.symbol,
      p_percent: command.percent,
      p_price: price,
      p_request_id: command.requestId,
    },
  };
}

/** The reasons the screen knows how to explain; anything else is "failed". */
export const demoErrors = [
  'bad_input',
  'price_unavailable',
  'feature_closed',
  'instrument_closed',
  'bad_leverage',
  'below_min',
  'above_max',
  'not_enough',
  'too_many',
  'bad_levels',
  'bad_level',
  'position_closed',
  'order_closed',
  'part_too_small',
  'competition_closed',
  'competition_not_joined',
  'failed',
] as const;
export type DemoError = (typeof demoErrors)[number];

/** A database refusal (PostgREST's error body) as one of the reasons above. */
export function demoErrorOf(body: unknown): DemoError {
  const error = (typeof body === 'object' && body !== null ? body : {}) as {
    code?: unknown;
    hint?: unknown;
  };
  if (error.code === 'PT503') return 'feature_closed';
  if (typeof error.hint === 'string' && (demoErrors as readonly string[]).includes(error.hint)) {
    return error.hint as DemoError;
  }
  if (error.code === '22023') return 'bad_input';
  return 'failed';
}
