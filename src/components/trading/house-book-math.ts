import type { HousePosition, Quote } from '@/lib/house';
import { parseUsdt } from '@/lib/money';
import { TradingDecimal as PriceDecimal } from '@/lib/money/trading';

/** The book's display estimate, using the position's own spread and the agreed server mid.
 * Only the authenticated server can execute or book a result. */
export function positionEstimate(position: HousePosition, quote: Quote | null) {
  if (!quote) return null;

  const spread = new PriceDecimal(position.spread_percent).div(200);
  const price = new PriceDecimal(quote.mid)
    .times(position.side === 'sell' ? spread.plus(1) : new PriceDecimal(1).minus(spread))
    .toDecimalPlaces(10, PriceDecimal.ROUND_HALF_UP);
  const entry = new PriceDecimal(position.entry_price);
  const movement = position.side === 'buy' ? price.minus(entry) : entry.minus(price);
  const pnl = PriceDecimal.max(
    new PriceDecimal(position.margin).negated(),
    movement.times(position.size).toDecimalPlaces(6, PriceDecimal.ROUND_FLOOR),
  );

  // An extreme estimate outside the booked ledger's range must never break the book UI.
  const pnlText = pnl.toFixed(6);
  let result: string | null = null;
  try {
    result = parseUsdt(pnlText).toFixed(6);
  } catch {
    // The actual close is computed and validated by the server.
  }
  return { price: price.toFixed(), pnl: result };
}

const PRICE_PATTERN = /^(?:0|[1-9]\d{0,19})(?:\.\d{1,10})?$/;
const PERCENT_PATTERN = /^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/;

export function validLevel(value: string) {
  return value === '' || (PRICE_PATTERN.test(value) && new PriceDecimal(value).gt(0));
}

export function validPercentage(value: string) {
  return (
    PERCENT_PATTERN.test(value) && new PriceDecimal(value).gt(0) && new PriceDecimal(value).lt(100)
  );
}
