import type { HouseAction, Market } from '@/lib/house';
import { TradingDecimal as D, type TradingValue } from '@/lib/money/trading';

export type TicketFields = {
  side: 'buy' | 'sell';
  type: 'market' | 'limit' | 'stop';
  margin: string;
  leverage: string;
  level: string;
  stopLoss: string;
  takeProfit: string;
  deviation: string;
};

export type TicketIssue =
  | 'unavailable'
  | 'badMargin'
  | 'belowMin'
  | 'aboveMax'
  | 'notEnough'
  | 'badLeverage'
  | 'badPrice'
  | 'badLevel'
  | 'badStopLoss'
  | 'badTakeProfit'
  | 'badDeviation';

type TicketFailure = { issue: TicketIssue; field?: keyof TicketFields };

type OpeningAction = Extract<HouseAction, { action: 'open' | 'order' }>;
type TicketAction =
  | Omit<Extract<OpeningAction, { action: 'open' }>, 'requestId'>
  | Omit<Extract<OpeningAction, { action: 'order' }>, 'requestId'>;

export type TicketPreview = {
  action: TicketAction;
  entry: string;
  size: string;
  maxLoss: string;
  stopOut: string;
  spreadCost: string;
  deviation: string | null;
};

/** Same positive, plain decimal syntax as private.parse_positive and private.parse_price. */
function positive(value: string, places: number): TradingValue | null {
  const pattern = new RegExp(`^(0|[1-9][0-9]{0,19})(\\.[0-9]{1,${places}})?$`);
  if (!pattern.test(value)) return null;
  const number = new D(value);
  return number.gt(0) ? number : null;
}

/** A preview only. The Edge Function supplies fresh prices and SQL alone executes and settles. */
export function previewHouseTicket(
  market: Market,
  available: string,
  fields: TicketFields,
): TicketPreview | TicketFailure {
  const quote = market.quote;
  const { min_margin, max_margin, max_leverage, spread_percent, stop_out_percent } = market;
  if (
    !quote ||
    !market.enabled ||
    min_margin === null ||
    max_margin === null ||
    max_leverage === null ||
    spread_percent === null ||
    stop_out_percent === null ||
    (market.reason !== null && market.reason !== 'reduce_only')
  ) {
    return { issue: 'unavailable' };
  }

  const margin = positive(fields.margin.trim(), 6);
  if (!margin) return { issue: 'badMargin', field: 'margin' };
  if (margin.lt(min_margin)) return { issue: 'belowMin', field: 'margin' };
  if (margin.gt(max_margin)) return { issue: 'aboveMax', field: 'margin' };
  if (margin.gt(available)) return { issue: 'notEnough', field: 'margin' };

  const leverageText = fields.leverage.trim();
  const leverage = Number(leverageText);
  if (
    !/^[1-9][0-9]*$/.test(leverageText) ||
    !Number.isSafeInteger(leverage) ||
    leverage > max_leverage
  ) {
    return { issue: 'badLeverage', field: 'leverage' };
  }

  const buying = fields.side === 'buy';
  const shown = new D(buying ? quote.ask : quote.bid);
  const pending = fields.type !== 'market';
  const entry = pending ? positive(fields.level.trim(), 10) : shown;
  if (!entry || entry.lte(0)) return { issue: 'badPrice', field: 'level' };
  if (pending) {
    // Buy limits and sell stops wait below the appropriate side of today's quote.
    const below = buying === (fields.type === 'limit');
    if (below ? entry.gte(shown) : entry.lte(shown)) return { issue: 'badLevel', field: 'level' };
  }

  const stopLoss = fields.stopLoss.trim();
  const takeProfit = fields.takeProfit.trim();
  // The market RPC validates protective levels against the agreed mid, while the pending
  // order RPC uses the requested opening level. Compare the same reference in the preview.
  const reference = pending ? entry : new D(quote.mid);
  if (stopLoss) {
    const price = positive(stopLoss, 10);
    if (!price || (buying ? price.gte(reference) : price.lte(reference)))
      return { issue: 'badStopLoss', field: 'stopLoss' };
  }
  if (takeProfit) {
    const price = positive(takeProfit, 10);
    if (!price || (buying ? price.lte(reference) : price.gte(reference)))
      return { issue: 'badTakeProfit', field: 'takeProfit' };
  }

  const deviation = pending ? '' : fields.deviation.trim();
  if (deviation) {
    const limit = positive(deviation, 6);
    if (!limit || limit.gt(100)) return { issue: 'badDeviation', field: 'deviation' };
  }

  // house_open_position and house_fill_order truncate size at 12 decimal places, and
  // persist the stop-out (opposite side price) rounded to 10 places.
  const size = margin.mul(leverage).div(entry).toDecimalPlaces(12, D.ROUND_DOWN);
  if (size.lte(0)) return { issue: 'belowMin', field: 'margin' };
  const lossPerUnit = margin.mul(new D(1).minus(new D(stop_out_percent).div(100))).div(size);
  const stopOut = buying
    ? D.max(entry.minus(lossPerUnit), '0.0000000001')
    : entry.plus(lossPerUnit);

  // Estimate the spread at an unchanged agreed price, in both directions, using the
  // two sides that the server publishes. For a pending order infer the mid from its level.
  const half = new D(spread_percent).div(200);
  const factor = buying ? new D(1).plus(half) : new D(1).minus(half);
  const oppositeFactor = buying ? new D(1).minus(half) : new D(1).plus(half);
  const opposite = pending
    ? entry.div(factor).mul(oppositeFactor).toDecimalPlaces(10)
    : new D(buying ? quote.bid : quote.ask);
  const spreadCost = entry.minus(opposite).abs().mul(size).toFixed(6, D.ROUND_CEIL);

  const common = {
    symbol: market.symbol,
    side: fields.side,
    margin: fields.margin.trim(),
    leverage,
    stopLoss: stopLoss || null,
    takeProfit: takeProfit || null,
  };
  return {
    action:
      fields.type === 'market'
        ? {
            ...common,
            action: 'open',
            shownPrice: shown.toFixed(10),
            maxDeviation: deviation || null,
          }
        : { ...common, action: 'order', orderType: fields.type, level: entry.toFixed(10) },
    entry: entry.toFixed(10),
    size: size.toFixed(12),
    maxLoss: margin.toFixed(6),
    stopOut: stopOut.toFixed(10),
    spreadCost,
    deviation: pending ? null : deviation || market.max_deviation_percent,
  };
}
