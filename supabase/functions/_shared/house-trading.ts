/**
 * Personal trading with real money (redesign steps 5b-3 and 5b-4): what a person may ask the
 * house-trading Edge Function to do, and how the database's refusals reach the screen. The
 * function reads both price sources itself (house-prices.ts); the browser never sends a
 * price. It may send the price its screen showed, only to check the deviation the person
 * accepts. Every limit is checked by the database.
 */
import { isHouseSymbol, type HouseSymbol, type SourcePrices } from './house-prices.ts';

/** A close cannot choose a cheaper or more expensive market by changing the request. */
export function matchesPosition(symbol: HouseSymbol, stored: unknown): boolean {
  return isHouseSymbol(stored) && stored === symbol;
}

export type HouseCommand =
  | {
      action: 'open';
      symbol: HouseSymbol;
      side: 'buy' | 'sell';
      margin: string;
      leverage: number;
      stopLoss: string | null;
      takeProfit: string | null;
      /** The price the screen showed for this side, and the deviation accepted, in percent. */
      shownPrice: string | null;
      maxDeviation: string | null;
      requestId: string;
    }
  | {
      action: 'order';
      symbol: HouseSymbol;
      side: 'buy' | 'sell';
      orderType: 'limit' | 'stop';
      /** The price that fills it, on the side's own price (ask for a buy, bid for a sell). */
      level: string;
      margin: string;
      leverage: number;
      stopLoss: string | null;
      takeProfit: string | null;
      requestId: string;
    }
  | { action: 'close'; symbol: HouseSymbol; position: number; percent: string; requestId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECIMAL = /^[0-9]{1,20}(\.[0-9]{1,10})?$/;

const optionalDecimal = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !DECIMAL.test(value)) throw new Error('bad_input');
  return value;
};

/**
 * Reads a request body into a command, or throws "bad_input". Only the shape is checked
 * here; the limits are the database's.
 */
export function parseHouseCommand(body: unknown): HouseCommand {
  if (typeof body !== 'object' || body === null) throw new Error('bad_input');
  const input = body as Record<string, unknown>;
  if (!isHouseSymbol(input.symbol)) throw new Error('bad_input');
  if (typeof input.requestId !== 'string' || !UUID.test(input.requestId)) {
    throw new Error('bad_input');
  }
  if (input.action === 'open' || input.action === 'order') {
    if (input.side !== 'buy' && input.side !== 'sell') throw new Error('bad_input');
    if (typeof input.margin !== 'string' || !DECIMAL.test(input.margin)) {
      throw new Error('bad_input');
    }
    if (typeof input.leverage !== 'number' || !Number.isInteger(input.leverage)) {
      throw new Error('bad_input');
    }
  }
  if (input.action === 'order') {
    if (input.orderType !== 'limit' && input.orderType !== 'stop') throw new Error('bad_input');
    if (typeof input.level !== 'string' || !DECIMAL.test(input.level)) throw new Error('bad_input');
    return {
      action: 'order',
      symbol: input.symbol,
      side: input.side as 'buy' | 'sell',
      orderType: input.orderType,
      level: input.level,
      margin: input.margin as string,
      leverage: input.leverage as number,
      stopLoss: optionalDecimal(input.stopLoss),
      takeProfit: optionalDecimal(input.takeProfit),
      requestId: input.requestId,
    };
  }
  if (input.action === 'open') {
    return {
      action: 'open',
      symbol: input.symbol,
      side: input.side as 'buy' | 'sell',
      margin: input.margin as string,
      leverage: input.leverage as number,
      stopLoss: optionalDecimal(input.stopLoss),
      takeProfit: optionalDecimal(input.takeProfit),
      shownPrice: optionalDecimal(input.shownPrice),
      maxDeviation: optionalDecimal(input.maxDeviation),
      requestId: input.requestId,
    };
  }
  if (input.action === 'close') {
    if (
      typeof input.position !== 'number' ||
      !Number.isSafeInteger(input.position) ||
      input.position < 1
    ) {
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

/** The database function and its arguments for a command, with the prices read on the server. */
export function houseRpcFor(
  command: HouseCommand,
  userId: string,
  prices: SourcePrices,
): { name: string; args: Record<string, unknown> } {
  if (command.action === 'open') {
    return {
      name: 'house_open_position',
      args: {
        p_user: userId,
        p_symbol: command.symbol,
        p_side: command.side,
        p_margin: command.margin,
        p_leverage: command.leverage,
        p_stop_loss: command.stopLoss,
        p_take_profit: command.takeProfit,
        p_shown_price: command.shownPrice,
        p_max_deviation: command.maxDeviation,
        p_prices: prices,
        p_request_id: command.requestId,
      },
    };
  }
  if (command.action === 'order') {
    return {
      name: 'house_place_order',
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
        p_prices: prices,
        p_request_id: command.requestId,
      },
    };
  }
  return {
    name: 'house_close_position',
    args: {
      p_user: userId,
      p_position: command.position,
      p_percent: command.percent,
      p_prices: prices,
      p_request_id: command.requestId,
    },
  };
}

/** The reasons the screen knows how to explain; anything else is "failed". */
export const houseErrors = [
  'bad_input',
  'signed_out',
  'feature_closed',
  'paused',
  'maintenance',
  'reduce_only',
  'solvency',
  'exposure_cap',
  'not_eligible',
  'instrument_closed',
  'bad_leverage',
  'below_min',
  'above_max',
  'above_user_max',
  'not_enough',
  'too_many',
  'bad_levels',
  'bad_level',
  'price_unavailable',
  'price_moved',
  'position_closed',
  'part_too_small',
  'failed',
] as const;
export type HouseError = (typeof houseErrors)[number];

/** A database refusal (PostgREST's error body) as one of the reasons above. */
export function houseErrorOf(body: unknown): HouseError {
  const error = (typeof body === 'object' && body !== null ? body : {}) as {
    code?: unknown;
    hint?: unknown;
    details?: unknown;
  };
  if (error.hint === 'reduce_only') {
    if (error.details === 'solvency') return 'solvency';
    if (error.details === 'exposure_cap' || error.details === 'total_exposure_cap')
      return 'exposure_cap';
  }
  if (typeof error.hint === 'string' && (houseErrors as readonly string[]).includes(error.hint)) {
    return error.hint as HouseError;
  }
  if (error.code === 'PT503') return 'feature_closed';
  if (error.code === '22023') return 'bad_input';
  return 'failed';
}
