import { Spade } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { DisclosureCard } from '@/components/casino/disclosure-card';
import { GAMES, GamePicker, type Game } from '@/components/casino/game-picker';
import { HelpCard } from '@/components/casino/help-card';
import { MoveMoney } from '@/components/casino/move-money';
import { RealBadge } from '@/components/casino/real-badge';
import { MoreSection } from '@/components/casino/more-section';
import { RecentRounds, type CasinoRound } from '@/components/casino/recent-rounds';
import { AgeCard, LockedCard } from '@/components/casino/safety-cards';
import { ReminderOnLoad } from '@/components/casino/safety-hints';
import { SeedsPanel } from '@/components/casino/seeds-panel';
import { CrownRise } from '@/components/casino/crown-rise';
import { CrownRoll } from '@/components/casino/crown-roll';
import { RoyalWheel } from '@/components/casino/royal-wheel';
import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { hasCasinoBalance, isBlocker, realView } from '@/lib/casino/real';
import type { RiseTerms, WheelTable } from '@/lib/casino/rise-wheel';
import { chipsText, type RollTerms } from '@/lib/casino/roll';
import { gameOf } from '@/lib/casino/round-headline';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

export const generateMetadata = screenMetadata('realCasino');

const RECENT = 10;

/**
 * The real-money casino. What shows depends only on what the database says: whether real
 * money is on, what still blocks this person, whether they accepted the latest risk text.
 */
export default async function Page({ params, searchParams }: PageProps<'/[locale]/real/casino'>) {
  const locale = await readLocale(params);
  const picked = (await searchParams).game;
  const game: Game = GAMES.find((known) => known === picked) ?? 'roll';
  const t = await getTranslations({ locale });
  const supabase = await supabaseServer();
  const { casino } = await getMessages();

  const comingSoon = (
    <ComingSoon locale={locale} screen="realCasino" copy="casino" icon={Spade} casino />
  );
  const [statusRead, disclosureRead] = await Promise.all([
    supabase.rpc('get_my_casino_real_status'),
    supabase.rpc('get_casino_disclosure'),
  ]);
  // Until the owner has set the casino's values the screen stays as it was.
  if (statusRead.error?.code === 'PT503') return comingSoon;
  const status = statusRead.data?.[0];
  const disclosure = disclosureRead.data?.[0];
  if (statusRead.error || !status || disclosureRead.error) {
    return (
      <>
        <h1 className="text-2xl font-semibold">{t('screens.realCasino.title')}</h1>
        <Notice kind="error" title={t('casino.loadFailed')} />
      </>
    );
  }

  const view = realView(status, !!disclosure?.accepted_at);
  if (view === 'comingSoon') return comingSoon;

  const needsAcknowledgement =
    !!disclosure && (!disclosure.accepted_at || status.blockers.includes('acknowledgement'));
  const inCasino = hasCasinoBalance(status.casino);
  const blockers = status.blockers.filter(isBlocker);

  // Only what the view shows is read.
  const showGames = view === 'ready';
  const needsSafety = view === 'blocked' || showGames;
  const [safetyRead, terms, seeds, rounds] = await Promise.all([
    needsSafety ? supabase.rpc('get_my_casino_safety') : null,
    showGames
      ? game === 'rise'
        ? supabase.rpc('get_casino_demo_rise_terms')
        : game === 'wheel'
          ? supabase.rpc('get_casino_demo_wheel_terms')
          : supabase.rpc('get_casino_demo_roll_terms')
      : null,
    showGames ? supabase.rpc('get_my_casino_seeds', { p_space: 'real', p_limit: 5 }) : null,
    view === 'closed' ? null : supabase.rpc('get_my_casino_real_rounds', { p_limit: RECENT }),
  ]);
  const safety = safetyRead?.data?.[0];
  // The terms (edge, chances, minimum bet) are the casino's own settings; whether the game takes
  // real bets now comes from the real status.
  const gameOpen = status.open_games.includes(game);
  const rules = terms?.data?.[0];
  // This game's own rounds, for the latest-results strip.
  const recent = ((rounds?.data ?? []) as CasinoRound[]).filter((row) => gameOf(row) === game);
  const termsReady = !!terms && !terms.error && (!!rules || game === 'wheel');
  const failed =
    (needsSafety && (!safetyRead || safetyRead.error || !safety)) ||
    !!seeds?.error ||
    !!rounds?.error;

  return (
    <>
      <h1 className="text-2xl font-semibold">{t('screens.realCasino.title')}</h1>
      <RealBadge />
      {failed ? (
        <Notice kind="error" title={t('casino.loadFailed')} />
      ) : (
        <NextIntlClientProvider messages={{ casino }}>
          {view === 'closed' && (
            <Notice
              title={t(
                `casino.real.closed.${status.closed_reason === 'paused' ? 'paused' : status.closed_reason === 'kill' ? 'kill' : 'off'}`,
              )}
            >
              <p>{t('casino.real.closed.text')}</p>
            </Notice>
          )}
          <section
            aria-labelledby="casino-balance-title"
            className="hero-card flex flex-col gap-4 rounded-2xl p-5 shadow-floating sm:p-6"
          >
            <h2 id="casino-balance-title" className="relative text-sm text-on-hero-secondary">
              {t('casino.real.balance.title')}
            </h2>
            <p className="relative flex flex-wrap items-baseline gap-x-2">
              <bdi
                dir="ltr"
                data-testid="casino-balance"
                className="amount-hero font-semibold wrap-anywhere tabular-nums"
              >
                {chipsText(status.casino, 'short')}
              </bdi>
              <span className="text-base text-on-hero-secondary">{t('casino.real.unit')}</span>
            </p>
            <p className="relative text-sm text-on-hero-secondary">
              {t('casino.real.balance.available')}:{' '}
              <bdi dir="ltr" data-testid="casino-available" className="font-semibold tabular-nums">
                {chipsText(status.available, 'short')}
              </bdi>
            </p>
            {showGames && (
              <p className="relative text-sm text-on-hero-secondary">
                {t('casino.real.balance.maxPayout')}:{' '}
                <bdi
                  dir="ltr"
                  data-testid="casino-max-payout"
                  className="font-semibold tabular-nums"
                >
                  {chipsText(status.max_payout)}
                </bdi>
              </p>
            )}
          </section>
          <p className="px-1 text-sm text-muted-foreground">{t('casino.real.note')}</p>
          {view !== 'closed' && (
            <Link
              href="/real/casino/limits"
              data-testid="casino-limits-link"
              className="inline-flex min-h-11 w-fit pressable items-center px-1 font-semibold underline underline-offset-4"
            >
              {t('casino.safety.limitsLink')}
            </Link>
          )}

          {view === 'blocked' && (
            <>
              {blockers.filter((b) => b !== 'acknowledgement' && b !== 'locked').length > 0 && (
                <section
                  aria-labelledby="casino-blockers-title"
                  data-testid="casino-blockers"
                  className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5"
                >
                  <h2 id="casino-blockers-title" className="text-lg font-semibold">
                    {t('casino.real.blockers.title')}
                  </h2>
                  <ul className="flex flex-col gap-3">
                    {blockers
                      .filter((b) => b !== 'acknowledgement' && b !== 'locked')
                      .map((blocker) => (
                        <li
                          key={blocker}
                          data-testid={`blocker-${blocker}`}
                          className="flex flex-col"
                        >
                          <span className="font-semibold">
                            {t(`casino.real.blockers.${blocker}.title`)}
                          </span>
                          <span className="text-muted-foreground">
                            {t(`casino.real.blockers.${blocker}.text`)}
                          </span>
                          {blocker === 'kyc' && (
                            <Link
                              href="/account/settings/identity"
                              className="inline-flex min-h-11 w-fit pressable items-center font-semibold underline underline-offset-4"
                            >
                              {t('casino.real.blockers.kyc.action')}
                            </Link>
                          )}
                        </li>
                      ))}
                  </ul>
                </section>
              )}
              {safety && blockers.includes('locked') && safety.locked_kind && (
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
              )}
              {needsAcknowledgement && disclosure && (
                <DisclosureCard
                  version={disclosure.version}
                  bodyAr={disclosure.body_ar}
                  bodyEn={disclosure.body_en}
                />
              )}
            </>
          )}

          {showGames && safety && (
            <>
              {!safety.age_confirmed ? (
                <AgeCard minAge={safety.min_age} />
              ) : (
                <>
                  {safety.reminder_due && <ReminderOnLoad space="real" />}
                  <GamePicker current={game} space="real" />
                  {!termsReady ? (
                    <Notice kind="error" title={t('casino.loadFailed')} />
                  ) : game === 'rise' ? (
                    <CrownRise
                      space="real"
                      terms={{ ...(rules as RiseTerms), open: gameOpen }}
                      recent={recent}
                      chips={status.casino}
                    />
                  ) : game === 'wheel' ? (
                    <RoyalWheel
                      space="real"
                      recent={recent}
                      tables={((terms?.data ?? []) as WheelTable[]).map((table) => ({
                        ...table,
                        open: gameOpen,
                      }))}
                      chips={status.casino}
                    />
                  ) : (
                    <CrownRoll
                      space="real"
                      terms={{ ...(rules as RollTerms), open: gameOpen }}
                      recent={recent}
                      chips={status.casino}
                    />
                  )}
                </>
              )}
            </>
          )}

          {(showGames || inCasino) && <MoveMoney canMoveIn={showGames} canMoveOut={inCasino} />}

          {(showGames || rounds) && (
            <MoreSection label={t('casino.more')}>
              {showGames && (
                <SeedsPanel
                  space="real"
                  active={seeds?.data?.find((seed) => !seed.revealed_at) ?? null}
                />
              )}
              {rounds && (
                <RecentRounds
                  space="real"
                  locale={locale}
                  rows={(rounds.data ?? []) as CasinoRound[]}
                />
              )}
            </MoreSection>
          )}
        </NextIntlClientProvider>
      )}
    </>
  );
}
