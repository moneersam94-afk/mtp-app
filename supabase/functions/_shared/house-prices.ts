/**
 * Personal trading with real money (redesign steps 5b-2 and 5b-4): the two price sources,
 * their latest prices and their one-minute candles, read on the
 * server. Binance is always one; the second is the one the owner picked (OKX or Coinbase,
 * rules 3.3, V17). Each source gives its latest traded price and the time the exchange
 * stamped on it. The database decides whether both are fresh and agree
 * (private.house_check_prices); a source that fails here is simply left out, so the
 * database sees it as missing and never uses one source alone.
 *
 * Real and demo stay separate: only the price-text helper is shared with the demo engine.
 */
import {
  CANDLES,
  fetchCandles as fetchBinanceCandles,
  priceText,
  type DemoCandle,
} from './demo-market.ts';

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

/** A closed one-minute candle: its opening time in ms, and four prices. */
export type SourceCandle = DemoCandle;

/** Each source's closed candles, oldest first: what the minute engine checks levels on. */
export type SourceCandles = Partial<Record<'binance' | SecondSource, SourceCandle[]>>;

const candleOf = (t: number, o: unknown, h: unknown, l: unknown, c: unknown): SourceCandle => ({
  t,
  o: priceText(o),
  h: priceText(h),
  l: priceText(l),
  c: priceText(c),
});

/**
 * OKX's one-minute candles, newest first: [ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm].
 * Only those OKX marks as closed (confirm "1") and that closed by now.
 */
export async function fetchOkxCandles(
  fetch: Fetch,
  symbol: HouseSymbol,
  nowMs: number,
): Promise<SourceCandle[]> {
  const body = (await json(
    fetch,
    `${OKX}/market/candles?instId=${base(symbol)}-USDT&bar=1m&limit=${CANDLES + 1}`,
    'OKX candles',
  )) as { code?: unknown; data?: unknown };
  if (body.code !== '0' || !Array.isArray(body.data)) throw new Error('OKX candles: no list');
  return (body.data as unknown[][])
    .filter((row) => Array.isArray(row) && row[8] === '1' && Number(row[0]) + 60_000 <= nowMs)
    .map((row) => candleOf(time(row[0], 'OKX candles'), row[1], row[2], row[3], row[4]))
    .sort((a, b) => a.t - b.t);
}

/**
 * Coinbase Exchange's one-minute candles, newest first: [time in seconds, low, high, open,
 * close, volume]. The candle still running is left out. A minute without trades has none.
 */
export async function fetchCoinbaseCandles(
  fetch: Fetch,
  symbol: HouseSymbol,
  nowMs: number,
): Promise<SourceCandle[]> {
  const body = await json(
    fetch,
    `${COINBASE}/products/${base(symbol)}-USDT/candles?granularity=60`,
    'Coinbase candles',
  );
  if (!Array.isArray(body)) throw new Error('Coinbase candles: no list');
  return (body as unknown[][])
    .filter((row) => Array.isArray(row) && typeof row[0] === 'number')
    .map((row) =>
      candleOf(
        (row[0] as number) * 1000,
        decimal(row[3]),
        decimal(row[2]),
        decimal(row[1]),
        decimal(row[4]),
      ),
    )
    .filter((candle) => candle.t + 60_000 <= nowMs)
    .sort((a, b) => a.t - b.t)
    .slice(-CANDLES);
}

/** Coinbase writes candle prices as JSON numbers; a plain decimal text is what the rest reads. */
function decimal(value: unknown): unknown {
  if (typeof value !== 'number') return value;
  const text = String(value);
  return Number.isFinite(value) && /^[0-9]+(\.[0-9]+)?$/.test(text) ? text : value;
}

const secondCandles: Record<SecondSource, typeof fetchOkxCandles> = {
  okx: fetchOkxCandles,
  coinbase: fetchCoinbaseCandles,
};

/** Both sources' closed candles. A source that fails is left out; its error comes back. */
export async function fetchSourceCandles(
  fetch: Fetch,
  symbol: HouseSymbol,
  secondSource: SecondSource | null,
  nowMs: number,
): Promise<{ candles: SourceCandles; errors: string[] }> {
  const candles: SourceCandles = {};
  const errors: string[] = [];
  const reads: Promise<void>[] = [
    fetchBinanceCandles(fetch, symbol, nowMs).then(
      (list) => void (candles.binance = list),
      (error: unknown) => void errors.push(String(error)),
    ),
  ];
  if (secondSource) {
    reads.push(
      secondCandles[secondSource](fetch, symbol, nowMs).then(
        (list) => void (candles[secondSource] = list),
        (error: unknown) => void errors.push(String(error)),
      ),
    );
  }
  await Promise.all(reads);
  return { candles, errors };
}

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
  /**
   * Hands both prices and both sources' candles to the database, which fills levels and
   * pending orders. Returns "ok" or the problem it found with the prices.
   */
  apply: (symbol: HouseSymbol, prices: SourcePrices, candles: SourceCandles) => Promise<string>;
};

export type HouseMarketRun = {
  checked: { symbol: string; verdict: string }[];
  failed: { symbol: string; error: string }[];
};

/** One run of the minute engine: each instrument on its own, so one failure does not stop the rest. */
export async function runHouseMarket(options: {
  store: HouseMarketStore;
  fetch: Fetch;
  now: () => number;
}): Promise<HouseMarketRun> {
  const run: HouseMarketRun = { checked: [], failed: [] };
  for (const { symbol, second_source } of await options.store.symbols()) {
    if (!isHouseSymbol(symbol)) {
      run.failed.push({ symbol, error: 'no price source' });
      continue;
    }
    try {
      const source = isSecondSource(second_source) ? second_source : null;
      const [read, history] = await Promise.all([
        fetchSourcePrices(options.fetch, symbol, source),
        fetchSourceCandles(options.fetch, symbol, source, options.now()),
      ]);
      for (const error of [...read.errors, ...history.errors]) run.failed.push({ symbol, error });
      run.checked.push({
        symbol,
        verdict: await options.store.apply(symbol, read.prices, history.candles),
      });
    } catch (error) {
      run.failed.push({ symbol, error: String(error) });
    }
  }
  return run;
}
