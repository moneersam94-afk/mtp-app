import { GraduationCap, Trophy } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { Avatar } from '@/components/account/avatar';
import { TimeUntil } from '@/components/challenges/time-until';
import { Amount } from '@/components/ui/amount';
import { Notice, Tag } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { avatarUrl } from '@/lib/avatar';
import {
  isBoardPhase,
  monthName,
  type BoardKind,
  type MonthlyBoardInfo,
  type MonthlyBoardRow,
} from '@/lib/boards';
import { isBoardLevel, isBoardRank, isPrizeStatus } from '@/lib/competitions';
import { parseUsdt } from '@/lib/money';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseUrl } from '@/lib/supabase/env';
import { cn } from '@/lib/utils';

const usdt = (value: string | null) => {
  if (value === null) return null;
  try {
    return parseUsdt(value);
  } catch {
    return null;
  }
};

/**
 * A monthly champions board (redesign step 9c-2): the referral board on the team page, the
 * academy board in the academy. Every figure comes from the database; a row shows a
 * username, a picture, badges and one count, never an amount of anyone's money or the
 * names of anyone's team. Prizes show only for a month the admin published them for.
 */
export async function MonthlyBoard({
  locale,
  kind,
  previous,
  href,
}: {
  locale: Locale;
  kind: BoardKind;
  /** Last month's board instead of this one. */
  previous: boolean;
  /** The page the board sits on, for the this month / last month switch. */
  href: '/account/team' | '/academy';
}) {
  const t = await getTranslations({ locale, namespace: 'boards' });
  const levels = await getTranslations({ locale, namespace: 'trades.limits.levels' });
  const ranks = await getTranslations({ locale, namespace: 'team.rank.names' });
  const { challenges } = await getMessages({ locale });
  const supabase = await supabaseServer();
  const [info, board] = await Promise.all([
    supabase.rpc('get_monthly_board_info', { p_kind: kind, p_previous: previous }),
    supabase.rpc('get_monthly_board', { p_kind: kind, p_previous: previous }),
  ]);
  const titleId = `champions-${kind}`;
  const Icon = kind === 'referral' ? Trophy : GraduationCap;

  const header = (
    <div className="flex flex-col gap-1">
      <h2 id={titleId} className="flex items-center gap-2 text-lg font-semibold">
        <Icon aria-hidden="true" className="size-5 shrink-0 text-gold" />
        {t(`${kind}.title`)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(`${kind}.lead`)}</p>
    </div>
  );

  const mine = info.data?.[0] as MonthlyBoardInfo | undefined;
  if (info.error || board.error || !mine) {
    return (
      <section aria-labelledby={titleId} className="flex flex-col gap-3">
        {header}
        <Notice kind="error" title={t('loadFailed')} />
      </section>
    );
  }
  if (!mine.is_open) {
    return (
      <section aria-labelledby={titleId} className="flex flex-col gap-3">
        {header}
        <p className="rounded-2xl bg-card p-5 text-muted-foreground">{t('notOpen')}</p>
      </section>
    );
  }

  const rows = (board.data ?? []) as MonthlyBoardRow[];
  const phase = isBoardPhase(mine.phase) ? mine.phase : 'running';
  const final = phase === 'final';
  const myPrize = usdt(mine.my_prize);
  const left = mine.my_score < mine.min_score ? mine.min_score - mine.my_score : 0;
  const score = (count: number) => t(`${kind}.score`, { count });

  return (
    <NextIntlClientProvider messages={{ challenges: { left: challenges.left } }}>
      <section
        aria-labelledby={titleId}
        className="flex flex-col gap-4"
        data-testid={`monthly-board-${kind}`}
      >
        {header}

        <nav aria-label={t('months')} className="flex gap-2">
          {(
            [
              [false, t('thisMonth')],
              [true, t('lastMonth')],
            ] as const
          ).map(([last, label]) => (
            <Link
              key={label}
              href={last ? `${href}?champions=last#${titleId}` : `${href}#${titleId}`}
              scroll={false}
              className={cn(
                'inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold',
                last === previous ? 'bg-foreground text-background' : 'bg-muted',
              )}
              {...(last === previous && { 'aria-current': 'page' as const })}
            >
              {label}
            </Link>
          ))}
        </nav>

        <div className="flex flex-col gap-3 rounded-2xl bg-card p-5">
          <p className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-semibold">{monthName(mine.month, locale)}</span>
            <span className="text-sm text-muted-foreground">
              {phase === 'running' ? (
                <>
                  {t('endsIn')} <TimeUntil target={mine.ends_at} />
                </>
              ) : phase === 'review' ? (
                t('reviewNote')
              ) : (
                t('finalNote')
              )}
            </span>
          </p>

          {mine.places.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm text-muted-foreground">{t('prizes')}</h3>
              <ol className="flex flex-wrap gap-2">
                {mine.places.map((amount, index) => {
                  const value = usdt(amount);
                  return (
                    <li key={index} className="rounded-xl bg-muted px-3 py-2 text-sm">
                      {t('place', { place: index + 1 })}{' '}
                      <span className="font-semibold">
                        {value ? <Amount value={value} precision="short" /> : '—'} USDT
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          <dl className="grid grid-cols-2 gap-3 border-t pt-3">
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">{t('yourScore')}</dt>
              <dd className="flex flex-col">
                <span className="font-semibold tabular-nums">{score(mine.my_score)}</span>
                {left > 0 && (
                  <span className="text-sm text-muted-foreground">{t('left', { left })}</span>
                )}
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">{t('yourPlace')}</dt>
              <dd className="flex flex-col">
                <span className="font-semibold tabular-nums">
                  {mine.my_place === null
                    ? '—'
                    : t('placeOf', { place: mine.my_place, of: mine.ranked })}
                </span>
                {myPrize && (
                  <span className="text-sm">
                    <Amount value={myPrize} precision="short" /> USDT
                    {isPrizeStatus(mine.my_prize_status) && (
                      <> · {t(`prizeStatus.${mine.my_prize_status}`)}</>
                    )}
                  </span>
                )}
              </dd>
            </div>
          </dl>
        </div>

        {rows.length === 0 ? (
          <p className="rounded-2xl bg-card p-5 text-muted-foreground">{t('empty')}</p>
        ) : (
          <ol
            className="flex flex-col overflow-hidden rounded-2xl bg-card"
            data-testid={`monthly-board-${kind}-rows`}
          >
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
                      {row.is_me && (
                        <span className="text-sm text-muted-foreground">{t('you')}</span>
                      )}
                    </span>
                    <span className="flex flex-wrap gap-1">
                      {isBoardLevel(row.level) && <Tag>{levels(row.level)}</Tag>}
                      {isBoardRank(row.team_rank) && <Tag>{ranks(row.team_rank)}</Tag>}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1 text-end">
                    <span className="flex flex-col items-end">
                      <span className="leading-tight text-lg font-semibold tabular-nums">
                        {row.score}
                      </span>
                      <span className="text-xs text-muted-foreground">{t(`${kind}.unit`)}</span>
                    </span>
                    {!row.qualified && (
                      <span className="text-sm text-muted-foreground">
                        {t('left', { left: Math.max(mine.min_score - row.score, 0) })}
                      </span>
                    )}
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
        <p className="px-1 text-sm text-muted-foreground">{t(`${kind}.rules`)}</p>
      </section>
    </NextIntlClientProvider>
  );
}
