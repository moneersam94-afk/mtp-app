import { createHash, createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  draw,
  drawFromHmac,
  DRAW_RANGE,
  riseStopHundredths,
  riseWins,
  ROLL_OUTCOMES,
  rollResult,
  roundHmacHex,
  sha256Hex,
  wheelSegment,
} from './fair';

// The same vectors are checked against the database in supabase/tests/casino_foundation.test.sql.
const VECTORS = [
  {
    serverSeed: '0000000000000000000000000000000000000000000000000000000000000000',
    clientSeed: 'king4trade',
    nonce: 0,
    hash: '60e05bd1b195af2f94112fa7197a5c88289058840ce7c6df9693756bc6250f55',
    draw: 4396979952959540n,
    roll: 9763,
    wheel5: 4,
    riseStop: 4012n,
    winsAt2375: true,
  },
  {
    serverSeed: '5f2b6c1a9e8d7c3b4a5f6e7d8c9b0a1f2e3d4c5b6a7f8e9d0c1b2a3f4e5d6c7b',
    clientSeed: 'player-seed',
    nonce: 1,
    hash: '0397ee0fea8271974431244861fad453934a0ef1da5a8503ec4edde1a41d8621',
    draw: 399075200648794n,
    roll: 886,
    wheel5: 0,
    riseStop: 104n,
    winsAt2375: false,
  },
  {
    serverSeed: 'a3c1e5f7092b4d6f8a0c2e4f6a8b0d2e4f6a8c0e2a4c6e8f0b2d4f6a8c0e2a4c',
    clientSeed: 'تاج',
    nonce: 42,
    hash: 'bf8982e807fc4c5d25a8b7dc5990b25b88ab12e1601526d446b11934a350c9c5',
    draw: 2045684273888837n,
    roll: 4542,
    wheel5: 2,
    riseStop: 174n,
    winsAt2375: false,
  },
];

// How many of all 2^52 draws give each Crown Roll result, Royal Wheel segment, or a Crown Rise
// win: the exact odds, with no sampling.
function drawsBelow(k: bigint, outcomes: bigint): bigint {
  // Draws d with floor(d * outcomes / 2^52) < k, i.e. d < ceil(k * 2^52 / outcomes).
  return (k * DRAW_RANGE + outcomes - 1n) / outcomes;
}

function riseWinningDraws(houseEdgePercent: string, target: string): bigint {
  // Binary search for the smallest winning draw; every larger draw wins too.
  let low = 0n;
  let high = DRAW_RANGE;
  while (low < high) {
    const middle = (low + high) / 2n;
    if (riseWins(middle, houseEdgePercent, target)) high = middle;
    else low = middle + 1n;
  }
  return DRAW_RANGE - low;
}

describe('the hashes match an independent implementation', () => {
  it('SHA-256 of the server seed', async () => {
    for (const v of VECTORS) {
      expect(await sha256Hex(v.serverSeed)).toBe(
        createHash('sha256').update(v.serverSeed).digest('hex'),
      );
    }
  });

  it('HMAC-SHA256 of "client seed:nonce", keyed with the server seed', async () => {
    for (const v of VECTORS) {
      const expected = createHmac('sha256', v.serverSeed)
        .update(`${v.clientSeed}:${v.nonce}`)
        .digest('hex');
      expect(await roundHmacHex(v.serverSeed, v.clientSeed, v.nonce)).toBe(expected);
    }
  });
});

describe('fixed vectors shared with the database', () => {
  it.each(VECTORS)('$clientSeed:$nonce', async (v) => {
    expect(await sha256Hex(v.serverSeed)).toBe(v.hash);
    const d = await draw(v.serverSeed, v.clientSeed, v.nonce);
    expect(d).toBe(v.draw);
    expect(rollResult(d)).toBe(v.roll);
    expect(wheelSegment(d, 5)).toBe(v.wheel5);
    expect(riseStopHundredths(d, '5')).toBe(v.riseStop);
    expect(riseWins(d, '5', '2.375')).toBe(v.winsAt2375);
  });
});

describe('edges of the draw', () => {
  it('the draw is the first 13 hex digits', () => {
    expect(drawFromHmac('0000000000000ffff')).toBe(0n);
    expect(drawFromHmac('fffffffffffff0000')).toBe(DRAW_RANGE - 1n);
  });

  it('the smallest and largest draws stay in range', () => {
    expect(rollResult(0n)).toBe(0);
    expect(rollResult(DRAW_RANGE - 1n)).toBe(ROLL_OUTCOMES - 1);
    expect(wheelSegment(0n, 5)).toBe(0);
    expect(wheelSegment(DRAW_RANGE - 1n, 5)).toBe(4);
    expect(riseStopHundredths(0n, '5')).toBe(95n);
    expect(riseWins(0n, '5', '1.01')).toBe(false);
  });

  it('refuses a wheel of one segment and a malformed decimal', () => {
    expect(() => wheelSegment(1n, 1)).toThrow();
    expect(() => riseWins(1n, '5%', '2')).toThrow();
  });
});

describe('exact odds over all 2^52 draws', () => {
  it('every Crown Roll result is equally likely, to within one draw', () => {
    const outcomes = BigInt(ROLL_OUTCOMES);
    const sizes = new Set<bigint>();
    for (let k = 0n; k < outcomes; k++)
      sizes.add(drawsBelow(k + 1n, outcomes) - drawsBelow(k, outcomes));
    expect(
      [...sizes].every(
        (size) => size === DRAW_RANGE / outcomes || size === DRAW_RANGE / outcomes + 1n,
      ),
    ).toBe(true);
  });

  it('every Royal Wheel segment is equally likely, to within one draw', () => {
    for (const segments of [2n, 5n, 10n, 37n]) {
      for (let k = 0n; k < segments; k++) {
        const size = drawsBelow(k + 1n, segments) - drawsBelow(k, segments);
        expect(size === DRAW_RANGE / segments || size === DRAW_RANGE / segments + 1n).toBe(true);
      }
    }
  });

  it('Crown Rise returns 95% at a 5% edge, whatever the target', () => {
    for (const target of ['1.01', '1.5', '2', '2.375', '3.88', '10', '50']) {
      const [whole, part = ''] = target.split('.');
      const scale = 10n ** BigInt(part.length);
      // return = target × P(win), compared exactly against 0.95 with a margin of 10^-12.
      const returned = BigInt(whole + part) * riseWinningDraws('5', target) * 10n ** 12n;
      const fair = 95n * 10n ** 10n * DRAW_RANGE * scale;
      const diff = returned > fair ? returned - fair : fair - returned;
      expect(diff * 10n ** 12n <= DRAW_RANGE * scale * 10n ** 12n).toBe(true);
    }
  });

  it('a 40% Crown Rise target of 2.375 wins 40% of draws', () => {
    const wins = riseWinningDraws('5', '2.375');
    // 0.4 × 2^52, within one draw.
    const expected = (DRAW_RANGE * 2n) / 5n;
    expect(wins - expected <= 1n && expected - wins <= 1n).toBe(true);
  });
});

describe('the draws look uniform', () => {
  // Node's synchronous HMAC (proven equal to WebCrypto above) keeps 40,000 rounds well inside the timeout.
  it('20 equal buckets pass a chi-square test over 40,000 rounds', () => {
    const buckets = new Array<number>(20).fill(0);
    const rounds = 40_000;
    for (let nonce = 0; nonce < rounds; nonce++) {
      const d = drawFromHmac(
        createHmac('sha256', '5f2b6c1a9e8d7c3b4a5f6e7d8c9b0a1f2e3d4c5b6a7f8e9d0c1b2a3f4e5d6c7b')
          .update(`uniformity:${nonce}`)
          .digest('hex'),
      );
      const bucket = Number((d * 20n) / DRAW_RANGE);
      buckets[bucket] = (buckets[bucket] ?? 0) + 1;
    }
    const expected = rounds / 20;
    const chiSquare = buckets.reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
    // The 0.1% critical value for 19 degrees of freedom. Fixed seeds: the result never changes.
    expect(chiSquare).toBeLessThan(43.82);
  });
});
