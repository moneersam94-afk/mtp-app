import { useTranslations } from 'next-intl';

import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

import { casinoBase, type Space } from './space';

export const GAMES = ['roll', 'rise', 'wheel'] as const;
export type Game = (typeof GAMES)[number];

/** The three games as links (`?game=`), the current one marked, so a reload keeps the pick. */
export function GamePicker({ current, space = 'demo' }: { current: Game; space?: Space }) {
  const t = useTranslations('casino');
  return (
    <nav aria-label={t('games.label')} className="flex flex-wrap gap-1 rounded-xl bg-card p-1">
      {GAMES.map((game) => (
        <Link
          key={game}
          href={`${casinoBase(space)}?game=${game}`}
          aria-current={game === current ? 'page' : undefined}
          data-testid={`game-${game}`}
          className={cn(
            'inline-flex min-h-11 flex-1 pressable items-center justify-center rounded-lg px-3 text-center whitespace-nowrap hover:bg-muted',
            game === current && 'bg-muted font-semibold',
          )}
        >
          {t(`${game}.title`)}
        </Link>
      ))}
    </nav>
  );
}
