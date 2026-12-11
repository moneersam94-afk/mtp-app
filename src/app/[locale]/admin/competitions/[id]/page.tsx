import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import {
  CancelCompetitionPrize,
  CompetitionActions,
  EntryReview,
} from '@/components/admin/competition-actions';
import { CompetitionForm } from '@/components/admin/competition-form';
import { Amount } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { DataTable, Notice, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import {
  isAdminCompetitionStatus,
  loadAdminCompetitions,
  loadCompetitionStandings,
} from '@/lib/admin/competitions';
import { localized } from '@/lib/challenges';
import { isPrizeStatus, returnText } from '@/lib/competitions';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/competitions/[id]'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('competitions.title') };
}

// A draft is edited here; once published it only changes status. After the end the admin
// reviews the places, may take an entry out with a reason, and pays with a fresh code.
export default async function Page({ params }: PageProps<'/[locale]/admin/competitions/[id]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const { competitions, failed } = await loadAdminCompetitions(id);
  const competition = competitions[0];
  if (!failed && !competition) notFound();
  const status =
    competition && isAdminCompetitionStatus(competition.status) ? competition.status : null;
  const reviewing = status === 'ended';
  const { standings, failed: standingsFailed } =
    competition && status !== 'draft'
      ? await loadCompetitionStandings(id)
      : { standings: [], failed: false };
  const winners = standings.filter((row) => row.place !== null && row.prize !== null).length;

  return (
    <>
      <Link
        href="/admin/competitions"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t('competitions.back')}
      </Link>
      {failed || !competition || !status ? (
        <Notice kind="error" title={t('competitions.loadFailed')} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
              {localized(locale, competition).title}
              <Tag>{t(`competitions.status.${status}`)}</Tag>
            </h1>
            <Link
              href={`/admin/competitions/new?copy=${competition.id}`}
              className={buttonStyles({ variant: 'secondary' })}
            >
              {t('competitions.copy')}
            </Link>
          </div>

          <dl className="grid grid-cols-1 gap-3 rounded-2xl bg-card p-5 sm:grid-cols-2 lg:grid-cols-3">
            {(
              [
                ['starts', <LocalTime key="s" iso={competition.starts_at} locale={locale} />],
                ['ends', <LocalTime key="e" iso={competition.ends_at} locale={locale} />],
                ['joinUntil', <LocalTime key="j" iso={competition.join_until} locale={locale} />],
                ['startBalance', <Amount key="b" value={parseUsdt(competition.start_balance)} />],
                ['minTrades', <span key="m">{competition.min_trades}</span>],
                ['prizeTotal', <Amount key="p" value={parseUsdt(competition.prize_total)} />],
                [
                  'repeats',
                  <span key="r">
                    {competition.repeats_monthly
                      ? t('competitions.facts.yes')
                      : t('competitions.facts.no')}
                  </span>,
                ],
                ['entries', <span key="n">{competition.entries}</span>],
              ] as const
            ).map(([key, value]) => (
              <div key={key} className="flex flex-col gap-1">
                <dt className="text-sm text-muted-foreground">{t(`competitions.facts.${key}`)}</dt>
                <dd className="font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>

          <section aria-labelledby="places-title" className="flex flex-col gap-2">
            <h2 id="places-title" className="font-semibold">
              {t('competitions.placesTitle')}
            </h2>
            <ol className="flex flex-wrap gap-2">
              {competition.places.map((amount, index) => (
                <li key={index} className="rounded-xl bg-muted px-3 py-2">
                  {t('competitions.place', { place: index + 1 })}{' '}
                  <span className="font-semibold">
                    <Amount value={parseUsdt(amount)} /> USDT
                  </span>
                </li>
              ))}
            </ol>
          </section>

          {status !== 'draft' && (
            <section aria-labelledby="standings-title" className="flex flex-col gap-3">
              <h2 id="standings-title" className="font-semibold">
                {t('competitions.review.title')}
              </h2>
              <p className="text-muted-foreground">
                {reviewing ? t('competitions.review.leadEnded') : t('competitions.review.lead')}
              </p>
              {standingsFailed ? (
                <Notice kind="error" title={t('competitions.loadFailed')} />
              ) : standings.length === 0 ? (
                <p className="text-muted-foreground">{t('competitions.review.empty')}</p>
              ) : (
                <DataTable
                  caption={t('competitions.review.caption')}
                  columns={[
                    { key: 'place', label: t('competitions.review.columns.place'), numeric: true },
                    { key: 'user', label: t('competitions.review.columns.user') },
                    {
                      key: 'result',
                      label: t('competitions.review.columns.result'),
                      numeric: true,
                    },
                    {
                      key: 'trades',
                      label: t('competitions.review.columns.trades'),
                      numeric: true,
                    },
                    { key: 'flags', label: t('competitions.review.columns.flags') },
                    { key: 'prize', label: t('competitions.review.columns.prize'), numeric: true },
                    { key: 'action', label: t('competitions.review.columns.action') },
                  ]}
                  rows={standings.map((row) => ({
                    id: String(row.entry_id),
                    cells: {
                      place: <span className="tabular-nums">{row.place ?? '—'}</span>,
                      user: <bdi dir="ltr">{row.username ? `@${row.username}` : '—'}</bdi>,
                      result: (
                        <span className="inline-flex flex-col items-end">
                          <bdi dir="ltr" className="font-semibold tabular-nums">
                            {returnText(row.return_percent)}%
                          </bdi>
                          <span className="text-sm text-muted-foreground">
                            <Amount value={parseUsdt(row.final_balance)} precision="short" />
                          </span>
                        </span>
                      ),
                      trades: <span className="tabular-nums">{row.trades}</span>,
                      flags: (
                        <span className="flex flex-wrap gap-1">
                          {!row.qualified && <Tag>{t('competitions.review.flags.notRanked')}</Tag>}
                          {row.shared_device && (
                            <Tag>{t('competitions.review.flags.sharedDevice')}</Tag>
                          )}
                          {!row.identity_approved && (
                            <Tag>{t('competitions.review.flags.noIdentity')}</Tag>
                          )}
                          {row.excluded && (
                            <Tag>
                              {t('competitions.review.flags.excluded', {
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
                            <Tag>{t(`competitions.review.prizeStatus.${row.paid_status}`)}</Tag>
                          )}
                          {row.paid_status === 'pending' && row.paid_expires_at && (
                            <span className="text-sm text-muted-foreground">
                              {t('competitions.review.until')}{' '}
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
                        <EntryReview entry={row.entry_id} excluded={row.excluded} />
                      ) : row.paid_status === 'pending' && row.paid_prize_id !== null ? (
                        <CancelCompetitionPrize id={row.paid_prize_id} />
                      ) : null,
                    },
                  }))}
                />
              )}
            </section>
          )}

          <CompetitionActions id={competition.id} status={status} winners={winners} />

          {status === 'draft' && (
            <section aria-labelledby="edit-title" className="flex flex-col gap-3">
              <h2 id="edit-title" className="font-semibold">
                {t('competitions.edit')}
              </h2>
              <CompetitionForm competition={competition} editId={competition.id} />
            </section>
          )}
        </>
      )}
    </>
  );
}
