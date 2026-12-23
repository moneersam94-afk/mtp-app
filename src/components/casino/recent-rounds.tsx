import { getTranslations } from 'next-intl/server';

import { EmptyState } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { chipsText, hundredthsText } from '@/lib/casino/roll';
import { cn } from '@/lib/utils';
import type { Database } from '@/types/database';

import { casinoBase, type Space } from './space';
import { Dices } from 'lucide-react';

export type CasinoRound =
  Database['public']['Functions']['get_my_casino_demo_rounds']['Returns'][number];

/** The player's last rounds, each with a link to check it. */
export async function RecentRounds({
  locale,
  rows,
  space = 'demo',
}: {
  locale: Locale;
  rows: CasinoRound[];
  space?: Space;
}) {
  const t = await getTranslations({ locale, namespace: 'casino.rounds' });
  const game = (round: CasinoRound) =>
    round.game === 'rise' || round.game === 'wheel' ? round.game : 'roll';
  // What the round came to, and what the player picked, per game.
  const headline = (round: CasinoRound) =>
    round.game === 'rise'
      ? `×${round.rise_stop}`
      : round.game === 'wheel'
        ? `×${chipsText(round.wheel_segments[round.wheel_segment] ?? '0')}`
        : hundredthsText(round.result);
  const pick = (round: CasinoRound) =>
    round.game === 'rise'
      ? t('targetAt', { target: chipsText(round.rise_target) })
      : round.game === 'wheel'
        ? t('wheelSegment', { number: round.wheel_segment + 1 })
        : t(round.roll_over ? 'overAt' : 'underAt', { threshold: hundredthsText(round.threshold) });
  return (
    <section aria-labelledby="rounds-title" className="flex flex-col gap-2">
      <h2 id="rounds-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      {rows.length === 0 ? (
        <EmptyState icon={Dices} title={t('empty')} text={t('emptyText')} />
      ) : (
        <ul data-testid="casino-rounds" className="divide-y rounded-xl bg-card px-4">
          {rows.map((round) => (
            <li
              key={round.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3"
            >
              <div className="flex min-w-0 flex-col">
                <span className="font-semibold">
                  <bdi dir="ltr" className="tabular-nums">
                    {headline(round)}
                  </bdi>{' '}
                  <span className={cn('text-sm', round.won ? 'text-profit' : 'text-loss')}>
                    {round.won ? t('won') : t('lost')}
                  </span>
                </span>
                <span className="text-sm text-muted-foreground">
                  {t(`games.${game(round)}`)} · {pick(round)} · {t('bet')}{' '}
                  <bdi dir="ltr">{chipsText(round.bet)}</bdi> · {t('payout')}{' '}
                  <bdi dir="ltr">{chipsText(round.payout)}</bdi>
                </span>
                <span className="text-sm text-muted-foreground">
                  <LocalTime iso={round.created_at} locale={locale} />
                </span>
              </div>
              <Link
                href={`${casinoBase(space)}/verify?round=${round.id}`}
                className="inline-flex min-h-touch items-center font-semibold underline underline-offset-4"
              >
                {t('verify')}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
