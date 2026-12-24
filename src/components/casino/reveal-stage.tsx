'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * The card a round plays in. While it plays, a transparent button covers it and says how to
 * jump to the result; the moving numbers inside are hidden from screen readers.
 */
export function RevealStage({
  running,
  onSkip,
  children,
  className,
}: {
  running: boolean;
  onSkip: () => void;
  children: ReactNode;
  className?: string;
}) {
  const t = useTranslations('casino.play');
  return (
    <div
      className={cn(
        'relative flex flex-col gap-3 rounded-2xl border bg-muted p-4 pb-10',
        className,
      )}
    >
      <div aria-hidden={running || undefined} className="flex flex-col gap-3">
        {children}
      </div>
      {running && (
        <button
          type="button"
          onClick={onSkip}
          className="absolute inset-0 flex min-h-11 items-end justify-center rounded-2xl bg-transparent pb-2 text-sm text-muted-foreground"
        >
          {t('skip')}
        </button>
      )}
    </div>
  );
}
