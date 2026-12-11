import { cn } from '@/lib/utils';

/**
 * The King4Trade mark: a crown whose three points are rising candles, on a gold band.
 * The candles take the current text color; the band and the jewel are always gold.
 */
export function LogoMark({ className, title }: { className?: string | undefined; title?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      className={cn('size-10 shrink-0', className)}
    >
      {/* Wicks */}
      <g className="stroke-current" strokeWidth="2.5" strokeLinecap="round">
        <path d="M12 17v19" />
        <path d="M24 7v29" />
        <path d="M36 12v24" />
      </g>
      {/* Candle bodies: left, middle (the tallest), right */}
      <g className="fill-current">
        <rect x="8.5" y="21" width="7" height="13" rx="2" />
        <rect x="20.5" y="12" width="7" height="22" rx="2" />
        <rect x="32.5" y="16" width="7" height="18" rx="2" />
      </g>
      {/* The crown's band and its jewel */}
      <g className="fill-gold-shine">
        <rect x="6" y="35.5" width="36" height="6" rx="3" />
        <circle cx="24" cy="4.5" r="2.5" />
      </g>
    </svg>
  );
}

/** The app icon: the mark in white on the brand gradient. */
export function LogoTile({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'hero-card inline-flex size-16 shrink-0 items-center justify-center rounded-2xl',
        className,
      )}
    >
      <LogoMark className="size-3/5 text-on-hero" />
    </span>
  );
}

/**
 * The name always reads left to right, with the 4 in gold. On the brand gradient the 4
 * takes the bright gold, which the text gold is too dark for.
 */
export function Wordmark({ className, onHero = false }: { className?: string; onHero?: boolean }) {
  return (
    <span dir="ltr" translate="no" className={cn('font-semibold whitespace-nowrap', className)}>
      King<span className={onHero ? 'text-gold-shine' : 'text-gold'}>4</span>Trade
    </span>
  );
}

/** Mark and name together, for the top bar and the sign-in screen. */
export function Logo({
  className,
  markClassName,
  wordmarkClassName,
}: {
  className?: string;
  markClassName?: string;
  wordmarkClassName?: string;
}) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-primary', className)}>
      <LogoMark className={markClassName} />
      <Wordmark className={cn('text-foreground', wordmarkClassName)} />
    </span>
  );
}
