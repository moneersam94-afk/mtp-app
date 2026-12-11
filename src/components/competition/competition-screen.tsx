import { Medal, Trophy } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { Avatar } from '@/components/account/avatar';
import { TimeUntil } from '@/components/challenges/time-until';
import { Amount } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState, Notice, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { avatarUrl } from '@/lib/avatar';
import { localized } from '@/lib/challenges';
import {
  isBoardLevel,
  isBoardRank,
  isCompetitionPhase,
  isPrizeStatus,
  returnText,
  shownCompetition,
  type BoardRow,
  type CompetitionAccount,
  type CompetitionView,
} from '@/lib/competitions';
import { parseUsdt } from '@/lib/money';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseUrl } from '@/lib/supabase/env';
import { cn } from '@/lib/utils';

import { JoinButton } from './join-button';

const usdt = (value: string | null) => {
  if (value === null) return null;
  try {
    return parseUsdt(value);
  } catch {
    return null;
  }
};

/** A return with its sign; the sign and the words carry the meaning, the color repeats it. */
function Return({ value }: { value: string | null }) {
  const text = returnText(value);
  return (
    <bdi
      dir="ltr"
      className={cn(
        'font-semibold tabular-nums',
        text.startsWith('+') && 'text-profit',
        text.startsWith('−') && 'text-loss',
      )}
    >
      {text === '—' ? text : `${text}%`}
    </bdi>
  );
}

async function Board({
  locale,
  competition,
  rows,
}: {
  locale: Locale;
  competition: CompetitionView;
  rows: BoardRow[];
}) {
  const t = await getTranslations({ locale, namespace: 'competition.board' });
  const levels = await getTranslations({ locale, namespace: 'trades.limits.levels' });
  const ranks = await getTranslations({ locale, namespace: 'team.rank.names' });
  const final = competition.phase === 'final';

  return (
    <section aria-labelledby="board-title" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="board-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
        <p className="text-sm text-muted-foreground">
          {competition.phase === 'review'
            ? t('reviewNote')
            : final
              ? t('finalNote')
              : t('liveNote', { min: competition.min_trades })}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-2xl bg-card p-5 text-muted-foreground">{t('empty')}</p>
      ) : (
        <ol className="flex flex-col overflow-hidden rounded-2xl bg-card" data-testid="board">
          {rows.map((row, index) => {
            const prize = usdt(row.prize);
            return (
              <li
                key={`${row.place ?? 'x'}-${index}`}
                className={cn(
                  'flex items-center gap-3 border-t px-4 py-3 first:border-t-0',
                  row.is_me && 'bg-muted',
                )}
                {...(row.is_me && { 'aria-current': 'true' as const })}
              >
                <span
                  className={cn(
                    'w-8 shrink-0 text-center font-semibold tabular-nums',
                    row.place === null && 'text-muted-foreground',
                  )}
                >
                  {row.place ?? '—'}
                </span>
                <Avatar
                  username={row.username}
                  url={avatarUrl(supabaseUrl, row.avatar_path)}
                  size="md"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-x-2 font-semibold">
                    {row.username ? (
                      <bdi dir="ltr" className="truncate">
                        @{row.username}
                      </bdi>
                    ) : (
                      <span>{t('noName')}</span>
                    )}
                    {row.is_me && <span className="text-sm text-muted-foreground">{t('you')}</span>}
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {isBoardLevel(row.level) && <Tag>{levels(row.level)}</Tag>}
                    {isBoardRank(row.team_rank) && <Tag>{ranks(row.team_rank)}</Tag>}
                  </span>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 text-end">
                  <Return value={row.return_percent} />
                  <span className="text-sm text-muted-foreground">
                    {row.qualified
                      ? t('trades', { count: row.trades })
                      : t('notRanked', { left: Math.max(competition.min_trades - row.trades, 0) })}
                  </span>
                  {prize && row.place !== null && (
                    <span className="text-sm">
                      {final ? t('won') : t('prize')} <Amount value={prize} precision="short" />{' '}
                      USDT
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

async function Mine({
  locale,
  competition,
  account,
}: {
  locale: Locale;
  competition: CompetitionView;
  account: CompetitionAccount | null;
}) {
  const t = await getTranslations({ locale, namespace: 'competition.mine' });
  const value = usdt(account?.value ?? competition.my_value);
  const prize = usdt(competition.my_prize);
  const trades = account?.trades ?? competition.my_trades ?? 0;

  return (
    <section
      aria-labelledby="mine-title"
      className="flex flex-col gap-4 rounded-2xl bg-card p-5"
      data-testid="competition-mine"
    >
      <h2 id="mine-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="flex flex-col gap-1">
          <dt className="text-sm text-muted-foreground">{t('value')}</dt>
          <dd className="font-semibold">
            {value ? <Amount value={value} precision="short" /> : '—'}
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-sm text-muted-foreground">{t('return')}</dt>
          <dd>
            <Return value={account?.return_percent ?? competition.my_return_percent} />
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-sm text-muted-foreground">{t('trades')}</dt>
          <dd className="flex flex-col">
            <span className="font-semibold tabular-nums">{trades}</span>
            {trades < competition.min_trades && (
              <span className="text-sm text-muted-foreground">
                {t('left', { left: competition.min_trades - trades })}
              </span>
            )}
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-sm text-muted-foreground">{t('place')}</dt>
          <dd className="font-semibold tabular-nums">
            {competition.phase === 'review'
              ? t('placeInReview')
              : (account?.place ?? competition.my_place ?? t('notRanked'))}
          </dd>
        </div>
      </dl>
      {competition.phase === 'final' && prize && (
        <Notice
          title={t(
            `prize.${isPrizeStatus(competition.my_prize_status) ? competition.my_prize_status : 'paid'}`,
          )}
        >
          <Amount value={prize} /> USDT
        </Notice>
      )}
      {competition.phase === 'running' && (
        <Link
          href={{ pathname: '/demo/trading', query: { competition: String(competition.id) } }}
          className={cn(buttonStyles(), 'self-start')}
          data-testid="competition-trade"
        >
          {t('trade')}
        </Link>
      )}
    </section>
  );
}

/**
 * The demo trading competition (redesign step 9c-1): the competition shown now, joining,
 * the person's competition account and the board. Virtual money; only the prizes are real,
 * paid from the marketing budget after the admin reviews the results.
 */
export async function CompetitionScreen({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: 'competition' });
  const { competition: messages, challenges } = await getMessages({ locale });
  const supabase = await supabaseServer();
  const list = await supabase.rpc('get_competitions');
  if (list.error?.code === 'PT503') return <Notice title={t('notAvailable')} />;
  if (list.error) return <Notice kind="error" title={t('loadFailed')} />;
  const competition = shownCompetition(list.data ?? []);
  if (!competition || !isCompetitionPhase(competition.phase)) {
    return (
      <EmptyState
        icon={Trophy}
        title={t('emptyTitle')}
        text={t('emptyText')}
        action={
          <Link href="/demo/trading" className={buttonStyles({ variant: 'secondary' })}>
            {t('toTrading')}
          </Link>
        }
      />
    );
  }

  const [board, account] = await Promise.all([
    supabase.rpc('get_competition_board', { p_competition: competition.id, p_limit: 50 }),
    competition.joined
      ? supabase.rpc('get_my_competition_account', { p_competition: competition.id })
      : Promise.resolve(null),
  ]);
  const { title, description } = localized(locale, competition);
  const start = usdt(competition.start_balance);
  const prizes = competition.places.map(usdt);

  return (
    <NextIntlClientProvider
      messages={{ competition: messages, challenges: { left: challenges.left } }}
    >
      <div className="flex rise-stagger flex-col gap-6">
        <section
          aria-labelledby="competition-title"
          className="flex flex-col gap-4 rounded-2xl bg-card p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <h2 id="competition-title" className="text-xl font-semibold">
                {title}
              </h2>
              {description && <p className="text-muted-foreground">{description}</p>}
            </div>
            <Tag>{t(`phase.${competition.phase}`)}</Tag>
          </div>
          {(competition.phase === 'running' || competition.phase === 'upcoming') && (
            <p className="font-semibold">
              {competition.phase === 'running' ? t('endsIn') : t('startsIn')}{' '}
              <TimeUntil
                target={
                  competition.phase === 'running' ? competition.ends_at : competition.starts_at
                }
              />
            </p>
          )}
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">{t('facts.window')}</dt>
              <dd>
                <LocalTime iso={competition.starts_at} locale={locale} /> –{' '}
                <LocalTime iso={competition.ends_at} locale={locale} />
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">{t('facts.joinUntil')}</dt>
              <dd>
                <LocalTime iso={competition.join_until} locale={locale} />
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">{t('facts.startBalance')}</dt>
              <dd className="font-semibold">
                {start ? <Amount value={start} precision="short" /> : '—'} {t('facts.virtual')}
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">{t('facts.minTrades')}</dt>
              <dd className="font-semibold tabular-nums">{competition.min_trades}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">{t('facts.entries')}</dt>
              <dd className="font-semibold tabular-nums">{competition.entries}</dd>
            </div>
          </dl>

          <div className="flex flex-col gap-2">
            <h3 className="font-semibold">{t('prizes.title')}</h3>
            <ol className="flex flex-wrap gap-2">
              {prizes.map((prize, index) => (
                <li
                  key={index}
                  className="inline-flex items-center gap-2 rounded-xl bg-muted px-3 py-2"
                >
                  <Medal aria-hidden="true" className="size-4 shrink-0" />
                  <span>{t('prizes.place', { place: index + 1 })}</span>
                  <span className="font-semibold">
                    {prize ? <Amount value={prize} precision="short" /> : '—'} USDT
                  </span>
                </li>
              ))}
            </ol>
            <p className="text-sm text-muted-foreground">{t('prizes.note')}</p>
          </div>

          {!competition.joined &&
            (competition.can_join ? (
              <JoinButton id={competition.id} />
            ) : (
              competition.phase !== 'final' &&
              competition.phase !== 'review' && (
                <p className="text-muted-foreground">{t('joinClosed')}</p>
              )
            ))}
        </section>

        {competition.joined && (
          <Mine
            locale={locale}
            competition={competition}
            account={(account?.data?.[0] as CompetitionAccount | undefined) ?? null}
          />
        )}

        {board.error ? (
          <Notice kind="error" title={t('loadFailed')} />
        ) : (
          <Board locale={locale} competition={competition} rows={board.data ?? []} />
        )}

        <p className="px-1 text-sm text-muted-foreground">{t('rules')}</p>
      </div>
    </NextIntlClientProvider>
  );
}
