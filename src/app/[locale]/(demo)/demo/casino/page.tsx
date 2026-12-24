import { Spade } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { CasinoReset } from '@/components/casino/casino-reset';
import { CrownRise } from '@/components/casino/crown-rise';
import { CrownRoll } from '@/components/casino/crown-roll';
import { GAMES, GamePicker, type Game } from '@/components/casino/game-picker';
import { MoreSection } from '@/components/casino/more-section';
import { RecentRounds, type CasinoRound } from '@/components/casino/recent-rounds';
import { HelpCard } from '@/components/casino/help-card';
import { AgeCard, LockedCard } from '@/components/casino/safety-cards';
import { ReminderOnLoad } from '@/components/casino/safety-hints';
import { RoyalWheel } from '@/components/casino/royal-wheel';
import { SeedsPanel } from '@/components/casino/seeds-panel';
import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import type { RiseTerms, WheelTable } from '@/lib/casino/rise-wheel';
import { chipsText, type RollTerms } from '@/lib/casino/roll';
import { gameOf } from '@/lib/casino/round-headline';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

export const generateMetadata = screenMetadata('demoCasino');

const RECENT = 10;

// Virtual chips only (docs/rules/casino.md §1.4). Every number comes from the database as text.
export default async function Page({ params, searchParams }: PageProps<'/[locale]/demo/casino'>) {
  const locale = await readLocale(params);
  // The picked game is in the address, so a link or a reload keeps it.
  const picked = (await searchParams).game;
  const game: Game = GAMES.find((known) => known === picked) ?? 'roll';
  const t = await getTranslations({ locale });
  const supabase = await supabaseServer();
  const { casino } = await getMessages();

  // The wallet opens the account on the first visit, so it is read before the rest.
  const wallet = await supabase.rpc('get_my_casino_demo_wallet');
  // Until the owner has set the demo casino's values the screen stays as it was.
  if (wallet.error?.code === 'PT503') {
    return <ComingSoon locale={locale} screen="demoCasino" copy="casino" icon={Spade} casino />;
  }
  // Only the picked game's terms are read.
  const [terms, seeds, rounds, safetyRead] = await Promise.all([
    game === 'rise'
      ? supabase.rpc('get_casino_demo_rise_terms')
      : game === 'wheel'
        ? supabase.rpc('get_casino_demo_wheel_terms')
        : supabase.rpc('get_casino_demo_roll_terms'),
    supabase.rpc('get_my_casino_seeds', { p_space: 'demo', p_limit: 5 }),
    supabase.rpc('get_my_casino_demo_rounds', { p_limit: RECENT }),
    supabase.rpc('get_my_casino_safety'),
  ]);
  const safety = safetyRead.data?.[0];
  const mine = wallet.data?.[0];
  // No row means no rules; a wheel with no usable table has no rows and gets its own notice.
  const rules = terms.data?.[0];
  // This game's own rounds, for the latest-results strip.
  const recent = ((rounds.data ?? []) as CasinoRound[]).filter((row) => gameOf(row) === game);

  return (
    <>
      <h1 className="text-2xl font-semibold">{t('screens.demoCasino.title')}</h1>
      {wallet.error ||
      terms.error ||
      seeds.error ||
      rounds.error ||
      safetyRead.error ||
      !safety ||
      !mine ||
      (!rules && game !== 'wheel') ? (
        <Notice kind="error" title={t('casino.loadFailed')} />
      ) : (
        <NextIntlClientProvider messages={{ casino }}>
          <div className="flex flex-col gap-2">
            <section
              aria-labelledby="casino-chips-title"
              className="hero-card flex flex-col gap-4 rounded-2xl p-5 shadow-floating sm:p-6"
            >
              <h2 id="casino-chips-title" className="relative text-sm text-on-hero-secondary">
                {t('casino.chips.title')}
              </h2>
              <p className="relative flex flex-wrap items-baseline gap-x-2">
                <bdi
                  dir="ltr"
                  data-testid="casino-chips"
                  className="amount-hero font-semibold wrap-anywhere tabular-nums"
                >
                  {chipsText(mine.chips, 'short')}
                </bdi>
                <span className="text-base text-on-hero-secondary">{t('casino.unit')}</span>
              </p>
              <p className="relative text-sm text-on-hero-secondary">
                {t('casino.chips.result')}:{' '}
                <bdi
                  dir="ltr"
                  data-testid="casino-period-result"
                  className="font-semibold tabular-nums"
                >
                  {chipsText(mine.period_result, 'short')}
                </bdi>
              </p>
            </section>
            <p className="px-1 text-sm text-muted-foreground">{t('casino.virtualNote')}</p>
            <Link
              href="/demo/casino/limits"
              data-testid="casino-limits-link"
              className="inline-flex min-h-11 w-fit pressable items-center px-1 font-semibold underline underline-offset-4"
            >
              {t('casino.safety.limitsLink')}
            </Link>
          </div>
          {!safety.age_confirmed ? (
            <AgeCard minAge={safety.min_age} />
          ) : safety.locked_kind ? (
            <>
              <LockedCard
                kind={safety.locked_kind as 'break' | 'exclusion'}
                until={safety.locked_until}
                permanent={safety.locked_permanent}
                canReopen={safety.can_reopen}
                reopensAt={safety.reopens_at}
                raiseWait={safety.raise_wait}
              />
              <HelpCard />
            </>
          ) : (
            <>
              {safety.reminder_due && <ReminderOnLoad />}
              <GamePicker current={game} />
              {game === 'rise' ? (
                <CrownRise terms={rules as RiseTerms} chips={mine.chips} recent={recent} />
              ) : game === 'wheel' ? (
                <RoyalWheel
                  tables={(terms.data ?? []) as WheelTable[]}
                  chips={mine.chips}
                  recent={recent}
                />
              ) : (
                <CrownRoll terms={rules as RollTerms} chips={mine.chips} recent={recent} />
              )}
            </>
          )}
          <MoreSection label={t('casino.more')}>
            <SeedsPanel active={seeds.data?.find((seed) => !seed.revealed_at) ?? null} />
            <RecentRounds locale={locale} rows={(rounds.data ?? []) as CasinoRound[]} />
          </MoreSection>
          <CasinoReset
            startingChips={mine.starting_chips}
            nextResetAt={mine.next_reset_at}
            allowed={new Date(mine.next_reset_at) <= new Date()}
          />
        </NextIntlClientProvider>
      )}
    </>
  );
}
