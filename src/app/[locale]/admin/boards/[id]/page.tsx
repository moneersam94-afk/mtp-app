import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { BoardActions, BoardEntryReview } from '@/components/admin/board-actions';
import { BoardForm } from '@/components/admin/board-form';
import { CancelCompetitionPrize } from '@/components/admin/competition-actions';
import { Amount } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { DataTable, Notice, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadAdminBoards, loadBoardStandings } from '@/lib/admin/boards';
import { isBoardKind, isBoardStatus, monthName } from '@/lib/boards';
import { isPrizeStatus } from '@/lib/competitions';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/boards/[id]'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('boards.title') };
}

// A draft is edited here; once published it only changes status. After the month the admin
// reviews the places, may take someone out with a reason, and pays with a fresh code.
export default async function Page({ params }: PageProps<'/[locale]/admin/boards/[id]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const { boards, failed } = await loadAdminBoards(id);
  const board = boards[0];
  if (!failed && !board) notFound();
  const status = board && isBoardStatus(board.status) ? board.status : null;
  const kind = board && isBoardKind(board.kind) ? board.kind : null;
  const reviewing = status === 'ended';
  const { standings, failed: standingsFailed } =
    board && status !== 'draft' && status !== 'cancelled'
      ? await loadBoardStandings(id)
      : { standings: [], failed: false };
  const winners = standings.filter((row) => row.place !== null && row.prize !== null).length;

  return (
    <>
      <Link
        href="/admin/boards"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t('boards.back')}
      </Link>
      {failed || !board || !status || !kind ? (
        <Notice kind="error" title={t('boards.loadFailed')} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
              {t(`boards.kinds.${kind}`)} · {monthName(board.month, locale)}
              <Tag>{t(`boards.status.${status}`)}</Tag>
            </h1>
            <Link
              href={`/admin/boards/new?copy=${board.id}`}
              className={buttonStyles({ variant: 'secondary' })}
            >
              {t('boards.copy')}
            </Link>
          </div>

          <dl className="grid grid-cols-1 gap-3 rounded-2xl bg-card p-5 sm:grid-cols-2 lg:grid-cols-4">
            {(
              [
                ['prizeTotal', <Amount key="p" value={parseUsdt(board.prize_total)} />],
                [
                  'repeats',
                  <span key="r">
                    {board.repeats_monthly ? t('boards.facts.yes') : t('boards.facts.no')}
                  </span>,
                ],
                ['minScore', <span key="m">{board.min_score ?? '—'}</span>],
                ['results', <span key="n">{board.results ?? '—'}</span>],
              ] as const
            ).map(([key, value]) => (
              <div key={key} className="flex flex-col gap-1">
                <dt className="text-sm text-muted-foreground">{t(`boards.facts.${key}`)}</dt>
                <dd className="font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>

          <section aria-labelledby="places-title" className="flex flex-col gap-2">
            <h2 id="places-title" className="font-semibold">
              {t('boards.placesTitle')}
            </h2>
            <ol className="flex flex-wrap gap-2">
              {board.places.map((amount, index) => (
                <li key={index} className="rounded-xl bg-muted px-3 py-2">
                  {t('boards.place', { place: index + 1 })}{' '}
                  <span className="font-semibold">
                    <Amount value={parseUsdt(amount)} /> USDT
                  </span>
                </li>
              ))}
            </ol>
          </section>

          {status !== 'draft' && status !== 'cancelled' && (
            <section aria-labelledby="standings-title" className="flex flex-col gap-3">
              <h2 id="standings-title" className="font-semibold">
                {t('boards.review.title')}
              </h2>
              <p className="text-muted-foreground">
                {reviewing ? t('boards.review.leadEnded') : t('boards.review.lead')}
              </p>
              {standingsFailed ? (
                <Notice kind="error" title={t('boards.loadFailed')} />
              ) : standings.length === 0 ? (
                <p className="text-muted-foreground">{t('boards.review.empty')}</p>
              ) : (
                <DataTable
                  caption={t('boards.review.caption')}
                  columns={[
                    { key: 'place', label: t('boards.review.columns.place'), numeric: true },
                    { key: 'user', label: t('boards.review.columns.user') },
                    {
                      key: 'score',
                      label: t(`boards.review.columns.score.${kind}`),
                      numeric: true,
                    },
                    { key: 'reached', label: t('boards.review.columns.reached'), date: true },
                    { key: 'flags', label: t('boards.review.columns.flags') },
                    { key: 'prize', label: t('boards.review.columns.prize'), numeric: true },
                    { key: 'action', label: t('boards.review.columns.action') },
                  ]}
                  rows={standings.map((row) => ({
                    id: row.user_id,
                    cells: {
                      place: <span className="tabular-nums">{row.place ?? '—'}</span>,
                      user: <bdi dir="ltr">{row.username ? `@${row.username}` : '—'}</bdi>,
                      score: <span className="font-semibold tabular-nums">{row.score}</span>,
                      reached: <LocalTime iso={row.reached_at} locale={locale} />,
                      flags: (
                        <span className="flex flex-wrap gap-1">
                          {!row.qualified && <Tag>{t('boards.review.flags.notRanked')}</Tag>}
                          {row.shared_device && <Tag>{t('boards.review.flags.sharedDevice')}</Tag>}
                          {!row.identity_approved && (
                            <Tag>{t('boards.review.flags.noIdentity')}</Tag>
                          )}
                          {row.excluded && (
                            <Tag>
                              {t('boards.review.flags.excluded', {
                                reason: row.exclude_reason ?? '—',
                              })}
                            </Tag>
                          )}
                        </span>
                      ),
                      prize: row.paid_prize ? (
                        <span className="inline-flex flex-col items-end gap-1">
                          <Amount value={parseUsdt(row.paid_prize)} />
                          {isPrizeStatus(row.paid_status) && (
                            <Tag>{t(`boards.review.prizeStatus.${row.paid_status}`)}</Tag>
                          )}
                          {row.paid_status === 'pending' && row.paid_expires_at && (
                            <span className="text-sm text-muted-foreground">
                              {t('boards.review.until')}{' '}
                              <LocalTime iso={row.paid_expires_at} locale={locale} />
                            </span>
                          )}
                        </span>
                      ) : row.prize ? (
                        <Amount value={parseUsdt(row.prize)} />
                      ) : (
                        '—'
                      ),
                      action: reviewing ? (
                        <BoardEntryReview
                          board={board.id}
                          user={row.user_id}
                          excluded={row.excluded}
                        />
                      ) : row.paid_status === 'pending' && row.paid_prize_id !== null ? (
                        <CancelCompetitionPrize id={row.paid_prize_id} />
                      ) : null,
                    },
                  }))}
                />
              )}
            </section>
          )}

          <BoardActions id={board.id} status={status} winners={winners} />

          {status === 'draft' && (
            <section aria-labelledby="edit-title" className="flex flex-col gap-3">
              <h2 id="edit-title" className="font-semibold">
                {t('boards.edit')}
              </h2>
              <BoardForm board={board} editId={board.id} />
            </section>
          )}
        </>
      )}
    </>
  );
}
