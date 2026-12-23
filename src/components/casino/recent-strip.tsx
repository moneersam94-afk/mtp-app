'use client';

import { useTranslations } from 'next-intl';

import { headline } from '@/lib/casino/round-headline';
import { cn } from '@/lib/utils';

import type { CasinoRound } from './recent-rounds';

/** The latest results of this game, newest first, as small pills. Nothing when there are none. */
export function RecentStrip({ rows }: { rows: CasinoRound[] }) {
  const t = useTranslations('casino.play');
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-col gap-1" data-testid="recent-strip">
      <p className="text-sm text-muted-foreground">{t('recent')}</p>
      {/* relative: the sr-only words stay inside the scrolling list, not past the page. */}
      <ul className="relative flex gap-2 overflow-x-auto pb-1">
        {rows.map((round) => (
          <li
            key={round.id}
            dir="ltr"
            className={cn(
              'shrink-0 rounded-full px-3 py-1 text-sm font-semibold tabular-nums',
              round.won ? 'bg-profit/15 text-profit' : 'bg-loss/15 text-loss',
            )}
          >
            {headline(round)}
            <span className="sr-only"> {t(round.won ? 'recentWon' : 'recentLost')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
