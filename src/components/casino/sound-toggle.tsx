'use client';

import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';

/** The sound switch in a game's header: a real button that says whether it is on. */
export function SoundToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const t = useTranslations('casino.play');
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      className={cn(
        'inline-flex min-h-11 shrink-0 pressable items-center rounded-xl border px-3 text-sm font-semibold',
        on ? 'border-gold text-gold' : 'text-muted-foreground',
      )}
    >
      {t(on ? 'soundOn' : 'soundOff')}
    </button>
  );
}
