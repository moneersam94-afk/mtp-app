import Decimal from 'decimal.js';

// Display estimates only. Prices have ten places, sizes twelve. Keep enough
// precision for their product before applying the engine's final rounding step.
export const TradingDecimal = Decimal.clone({ precision: 70, rounding: Decimal.ROUND_HALF_UP });
export type TradingValue = Decimal;
