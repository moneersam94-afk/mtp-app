'use client';

import { Volume2, VolumeX } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';

/** The sound switch in a game's header: an icon button that says whether it is on. */
export function SoundToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const t = useTranslations('casino.play');
  const Icon = on ? Volume2 : VolumeX;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={t(on ? 'soundOn' : 'soundOff')}
      onClick={onToggle}
      className={cn(
        'ms-auto inline-flex size-11 shrink-0 pressable items-center justify-center rounded-full',
        on ? 'text-gold' : 'text-muted-foreground',
      )}
    >
      <Icon aria-hidden="true" className="size-5" />
    </button>
  );
}
