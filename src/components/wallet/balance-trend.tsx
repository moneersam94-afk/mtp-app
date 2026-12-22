import { cn } from '@/lib/utils';

import { ShownWithBalances } from './balance-privacy';

const WIDTH = 300;
const HEIGHT = 56;

/**
 * The total over the last days as a soft line on the balance card. Display only: the numbers
 * become plain floats for drawing and nothing is worked out from them. Left out when there is
 * nothing to draw (no money yet).
 */
export function BalanceTrend({ totals, label }: { totals: string[]; label: string }) {
  const values = totals.map(Number);
  if (values.length < 2 || values.every((value) => value === 0)) return null;
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const points = values.map((value, index) => {
    const x = (index / (values.length - 1)) * WIDTH;
    // A flat line sits in the middle; otherwise the lowest day is at the bottom.
    const y = span === 0 ? HEIGHT / 2 : 4 + (1 - (value - low) / span) * (HEIGHT - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M${points.join(' L')}`;
  // Green when the period ends higher, rose when lower: the color says the direction.
  const tone =
    values.at(-1)! > values[0]!
      ? 'text-profit-on-hero'
      : values.at(-1)! < values[0]!
        ? 'text-loss-on-hero'
        : 'text-on-hero';

  return (
    <ShownWithBalances>
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        className={cn('relative -mx-1 h-20 w-full', tone)}
      >
        <defs>
          <linearGradient id="balance-trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.3" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
          {/* The line comes in from the brand indigo and settles in its direction color. */}
          <linearGradient id="balance-trend-line" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" className="text-tint" stopColor="currentColor" />
            <stop offset="35%" stopColor="currentColor" />
          </linearGradient>
        </defs>
        <path d={`${line} L${WIDTH},${HEIGHT} L0,${HEIGHT} Z`} fill="url(#balance-trend-fill)" />
        <path
          d={line}
          fill="none"
          stroke="url(#balance-trend-line)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </ShownWithBalances>
  );
}
