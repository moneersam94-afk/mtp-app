// What a finished round came to, as the recent rounds and the latest-results strip show it.
import type { CasinoRound } from '@/components/casino/recent-rounds';

import { chipsText, hundredthsText } from './roll';

export type CasinoGame = 'roll' | 'rise' | 'wheel';

/** The game of a round; anything that is not Rise or Wheel is Crown Roll. */
export const gameOf = (round: CasinoRound): CasinoGame =>
  round.game === 'rise' || round.game === 'wheel' ? round.game : 'roll';

/** What the round came to: the stop, the segment's multiplier or the roll. */
export const headline = (round: CasinoRound): string =>
  round.game === 'rise'
    ? `×${round.rise_stop}`
    : round.game === 'wheel'
      ? `×${chipsText(round.wheel_segments[round.wheel_segment] ?? '0')}`
      : hundredthsText(round.result);
