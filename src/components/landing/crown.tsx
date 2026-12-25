import { useId } from 'react';

import { cn } from '@/lib/utils';

// The emblem inside the crown: three candle bars, short, tall, middle.
const bars = [
  { x: 44.5, y: 52, height: 18 },
  { x: 56.5, y: 44, height: 26 },
  { x: 68.5, y: 49, height: 21 },
] as const;

/**
 * The landing's crown: a gold silhouette with three points, each tipped with a ball, a wide
 * band, and the three candles as a dark emblem in its body. Light and shade come from SVG
 * gradients, so it costs no image and no script. A bar in `lit` shines (the step it stands for).
 */
export function Crown({ lit = [], className }: { lit?: readonly boolean[]; className?: string }) {
  const id = useId();
  const shade = `${id}-shade`;
  const ball = `${id}-ball`;

  return (
    <svg viewBox="0 0 120 100" aria-hidden="true" className={cn('h-auto w-64', className)}>
      <defs>
        <linearGradient id={shade} gradientUnits="userSpaceOnUse" x1="30" y1="6" x2="90" y2="96">
          <stop offset="0" stopColor="var(--on-hero)" stopOpacity="0.65" />
          <stop offset="0.4" stopColor="var(--on-hero)" stopOpacity="0" />
          <stop offset="1" stopColor="var(--background)" stopOpacity="0.5" />
        </linearGradient>
        <radialGradient id={ball} cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="var(--on-hero)" stopOpacity="0.85" />
          <stop offset="0.6" stopColor="var(--on-hero)" stopOpacity="0" />
          <stop offset="1" stopColor="var(--background)" stopOpacity="0.4" />
        </radialGradient>
      </defs>
      {/* The crown's body, with its three points */}
      <path
        d="M14 80 20 28 42 52 60 14 78 52 100 28 106 80Z"
        strokeLinejoin="round"
        strokeWidth="3"
        className="fill-gold-shine stroke-gold-shine"
      />
      <path
        d="M14 80 20 28 42 52 60 14 78 52 100 28 106 80Z"
        strokeLinejoin="round"
        strokeWidth="3"
        fill={`url(#${shade})`}
        className="stroke-on-hero/35"
      />
      {/* A ball on each point; the middle one stands higher */}
      {[
        [20, 24, 6],
        [60, 9, 7],
        [100, 24, 6],
      ].map(([cx, cy, r]) => (
        <g key={cx}>
          <circle cx={cx} cy={cy} r={r} className="fill-gold-shine" />
          <circle cx={cx} cy={cy} r={r} fill={`url(#${ball})`} />
        </g>
      ))}
      {/* The emblem */}
      {bars.map((bar, index) => (
        <rect
          key={bar.x}
          x={bar.x}
          y={bar.y}
          width="7"
          height={bar.height}
          rx="2"
          className={cn(
            'transition-colors duration-300 motion-reduce:transition-none',
            lit[index] ? 'fill-on-hero' : 'fill-background/60',
          )}
        />
      ))}
      {/* The band */}
      <rect x="12" y="82" width="96" height="13" rx="6.5" className="fill-gold-shine" />
      <rect x="12" y="82" width="96" height="13" rx="6.5" fill={`url(#${shade})`} />
    </svg>
  );
}
