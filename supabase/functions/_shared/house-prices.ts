/**
 * Personal trading with real money (redesign step 5b-2): the two price sources, read on the
 * server. Binance is always one; the second is the one the owner picked (OKX or Coinbase,
 * rules 3.3, V17). Each source gives its latest traded price and the time the exchange
 * stamped on it. The database decides whether both are fresh and agree
 * (private.house_check_prices); a source that fails here is simply left out, so the
 * database sees it as missing and never uses one source alone.
 *
 * Real and demo stay separate: only the price-text helper is shared with the demo engine.
 */
import { priceText } from './demo-market.ts';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The instruments with a price source. */
export const houseSymbols = ['BTC/USDT', 'ETH/USDT'] as const;
export type HouseSymbol = (typeof houseSymbols)[number];

export const isHouseSymbol = (value: unknown): value is HouseSymbol =>
  typeof value === 'string' && (houseSymbols as readonly string[]).includes(value);

/** The second sources that have code. */
export const secondSources = ['okx', 'coinbase'] as const;
export type SecondSource = (typeof secondSources)[number];

export const isSecondSource = (value: unknown): value is SecondSource =>
  typeof value === 'string' && (secondSources as readonly string[]).includes(value);

/** A price and the exchange's time for it, in milliseconds since the epoch. */
export type SourcePrice = { price: string; at: number };

/** What the database receives: one entry per source that answered. */
export type SourcePrices = Partial<Record<'binance' | SecondSource, SourcePrice>>;

const BINANCE = 'https://data-api.binance.vision/api/v3';
const OKX = 'https://www.okx.com/api/v5';
const COINBASE = 'https://api.exchange.coinbase.com';

const base = (symbol: HouseSymbol) => symbol.split('/')[0] ?? '';

function time(value: unknown, what: string): number {
  const ms = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isSafeInteger(ms) || ms <= 0) throw new Error(`${what}: no time`);
  return ms;
}

async function json(fetch: Fetch, url: string, what: string): Promise<unknown> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${what}: HTTP ${response.status}`);
  return response.json();
}

/** Binance's last trade: [{ price, time }]. */
export async function fetchBinance(fetch: Fetch, symbol: HouseSymbol): Promise<SourcePrice> {
  const body = await json(fetch, `${BINANCE}/trades?symbol=${base(symbol)}USDT&limit=1`, 'Binance');
  const trade = Array.isArray(body) ? (body[0] as { price?: unknown; time?: unknown }) : undefined;
  if (!trade) throw new Error('Binance: no trade');
  return { price: priceText(trade.price), at: time(trade.time, 'Binance') };
}

/** OKX's ticker: { code: "0", data: [{ last, ts }] }, the time as text in milliseconds. */
export async function fetchOkx(fetch: Fetch, symbol: HouseSymbol): Promise<SourcePrice> {
  const body = (await json(fetch, `${OKX}/market/ticker?instId=${base(symbol)}-USDT`, 'OKX')) as {
    code?: unknown;
    data?: { last?: unknown; ts?: unknown }[];
  };
  const ticker = body.code === '0' ? body.data?.[0] : undefined;
  if (!ticker) throw new Error('OKX: no ticker');
  return { price: priceText(ticker.last), at: time(ticker.ts, 'OKX') };
}

/** Coinbase Exchange's ticker: { price, time }, the time in ISO 8601. */
export async function fetchCoinbase(fetch: Fetch, symbol: HouseSymbol): Promise<SourcePrice> {
  const body = (await json(
    fetch,
    `${COINBASE}/products/${base(symbol)}-USDT/ticker`,
    'Coinbase',
  )) as { price?: unknown; time?: unknown };
  const at = typeof body.time === 'string' ? Date.parse(body.time) : NaN;
  return { price: priceText(body.price), at: time(at, 'Coinbase') };
}

const second: Record<SecondSource, typeof fetchOkx> = { okx: fetchOkx, coinbase: fetchCoinbase };

/**
 * Both sources at once. A source that fails is left out and its error returned beside the
 * prices, for the logs; the database then refuses to use the other one alone.
 */
export async function fetchSourcePrices(
  fetch: Fetch,
  symbol: HouseSymbol,
  secondSource: SecondSource | null,
): Promise<{ prices: SourcePrices; errors: string[] }> {
  const prices: SourcePrices = {};
  const errors: string[] = [];
  const reads: Promise<void>[] = [
    fetchBinance(fetch, symbol).then(
      (price) => void (prices.binance = price),
      (error: unknown) => void errors.push(String(error)),
    ),
  ];
  if (secondSource) {
    reads.push(
      second[secondSource](fetch, symbol).then(
        (price) => void (prices[secondSource] = price),
        (error: unknown) => void errors.push(String(error)),
      ),
    );
  }
  await Promise.all(reads);
  return { prices, errors };
}

/** An instrument the engine watches, with the second source the owner picked. */
export type WatchedSymbol = { symbol: string; second_source: string | null };

export type HouseMarketStore = {
  symbols: () => Promise<WatchedSymbol[]>;
  /** Hands both prices to the database. Returns "ok" or the problem it found. */
  record: (symbol: HouseSymbol, prices: SourcePrices) => Promise<string>;
};

export type HouseMarketRun = {
  checked: { symbol: string; verdict: string }[];
  failed: { symbol: string; error: string }[];
};

/** One run of the minute engine: each instrument on its own, so one failure does not stop the rest. */
export async function runHouseMarket(options: {
  store: HouseMarketStore;
  fetch: Fetch;
}): Promise<HouseMarketRun> {
  const run: HouseMarketRun = { checked: [], failed: [] };
  for (const { symbol, second_source } of await options.store.symbols()) {
    if (!isHouseSymbol(symbol)) {
      run.failed.push({ symbol, error: 'no price source' });
      continue;
    }
    try {
      const source = isSecondSource(second_source) ? second_source : null;
      const { prices, errors } = await fetchSourcePrices(options.fetch, symbol, source);
      for (const error of errors) run.failed.push({ symbol, error });
      run.checked.push({ symbol, verdict: await options.store.record(symbol, prices) });
    } catch (error) {
      run.failed.push({ symbol, error: String(error) });
    }
  }
  return run;
}
