import { Decimal as BaseDecimal } from 'decimal.js';

/**
 * Mirrors the database type numeric(20,6): 14 integer digits and 6 decimals.
 *
 * Amounts enter as strings only. A JS number may already have lost precision
 * before it gets here, so it is rejected even when it looks exact.
 *
 * There is deliberately no rounding here. The rounding rule and who receives
 * the remainder are an open owner decision (before task 1.2), so any value
 * that does not fit exactly is an error instead of being rounded silently.
 */
export const USDT_SCALE = 6;
export const USDT_INTEGER_DIGITS = 14;

const PRECISION = 60;

// A private clone, so no other code can change our precision through the global Decimal.
const MoneyDecimal = BaseDecimal.clone({
  precision: PRECISION,
  toExpNeg: -PRECISION,
  toExpPos: PRECISION,
  defaults: true,
});

declare const usdtBrand: unique symbol;

/** An amount already validated against numeric(20,6). */
export type Usdt = BaseDecimal & { readonly [usdtBrand]: true };

export class InvalidAmountError extends Error {
  override readonly name = 'InvalidAmountError';
}

// Plain notation and Western digits only: no exponent, separators, spaces or leading zeros.
const USDT_PATTERN = /^-?(?:0|[1-9]\d{0,13})(?:\.\d{1,6})?$/;

const LIMIT = new MoneyDecimal(10).pow(USDT_INTEGER_DIGITS);

function brand(value: BaseDecimal): Usdt {
  // Decimal keeps a signed zero; a "-0.000000" balance must never be shown or stored.
  return (value.isZero() ? new MoneyDecimal(0) : value) as Usdt;
}

/** Parses an amount received from the database, a provider or a form. */
export function parseUsdt(input: string): Usdt {
  if (typeof input !== 'string' || !USDT_PATTERN.test(input)) {
    throw new InvalidAmountError('Amount must be a plain decimal string that fits numeric(20,6).');
  }
  return brand(new MoneyDecimal(input));
}

/** Confirms that a calculated value fits numeric(20,6) exactly. Never rounds. */
export function assertUsdt(value: BaseDecimal): Usdt {
  if (!value.isFinite() || value.decimalPlaces() > USDT_SCALE || value.abs().gte(LIMIT)) {
    throw new InvalidAmountError('Calculated amount does not fit numeric(20,6) exactly.');
  }
  return brand(new MoneyDecimal(value));
}

/** Serializes for the database or an API: always 6 decimals, never an exponent. */
export function serializeUsdt(amount: Usdt): string {
  return assertUsdt(amount).toFixed(USDT_SCALE);
}

export function addUsdt(left: Usdt, right: Usdt): Usdt {
  return assertUsdt(left.plus(right));
}

export function subtractUsdt(left: Usdt, right: Usdt): Usdt {
  return assertUsdt(left.minus(right));
}
