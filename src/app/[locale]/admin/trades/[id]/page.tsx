import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { PhaseTag } from '@/components/admin/phase-tag';
import { ResultLines } from '@/components/admin/result-lines';
import { TradeActions } from '@/components/admin/trade-actions';
import { TradeResultActions } from '@/components/admin/trade-result-actions';
import { Amount } from '@/components/ui/amount';
import { Notice, Tag } from '@/components/ui/display';
import { Group, Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadAdminTrades, loadTradeResult } from '@/lib/admin/load';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';

function tradeId(value: string): number {
  if (!/^[1-9][0-9]{0,15}$/.test(value)) notFound();
  return Number(value);
}

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/trades/[id]'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('trades.title') };
}

export default async function Page({ params }: PageProps<'/[locale]/admin/trades/[id]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const { trades, failed } = await loadAdminTrades(tradeId((await params).id));
  const trade = trades[0];
  if (!trade && !failed) notFound();
  const result = trade?.phase === 'closed' ? await loadTradeResult(trade.id) : null;

  return (
    <>
      <Link
        href="/admin/trades"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t('trades.detail.back')}
      </Link>
      {failed || !trade ? (
        <Notice kind="error" title={t('errors.loadFailed')} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">
              <bdi dir="ltr">{trade.code}</bdi> · <bdi dir="ltr">{trade.instrument}</bdi>
            </h1>
            <span data-testid="trade-phase">
              <PhaseTag phase={trade.phase} />
            </span>
          </div>

          <Group title={t('trades.detail.terms')}>
            <Row label={t('trades.detail.window')}>
              <LocalTime iso={trade.entry_opens_at} locale={locale} />
              {' – '}
              <LocalTime iso={trade.entry_closes_at} locale={locale} />
            </Row>
            <Row label={t('trades.columns.cap')}>
              <span data-testid="trade-cap">
                <Amount value={parseUsdt(trade.cap)} />
              </span>
            </Row>
            <Row label={t('trades.detail.perUser')}>
              <Amount value={parseUsdt(trade.min_per_user)} />
              {' – '}
              <Amount value={parseUsdt(trade.max_per_user)} />
            </Row>
            <Row
              label={t('trades.detail.stopLoss')}
              note={t('trades.detail.maxLoss', { percent: trade.max_loss_percent })}
            >
              <bdi dir="ltr" className="tabular-nums" data-testid="trade-stop-loss">
                {trade.stop_loss_level}
              </bdi>
            </Row>
            <Row label={t('trades.detail.auto')}>
              {t(trade.allow_auto ? 'trades.detail.yes' : 'trades.detail.no')}
            </Row>
            <Row label={t('trades.detail.quota')}>
              {t(trade.quota_exempt ? 'trades.detail.exempt' : 'trades.detail.counts')}
            </Row>
            <Row label={t('trades.detail.minLevel')}>
              {trade.min_level
                ? t('trades.form.minLevelFrom', {
                    level: t(`academy.form.levels.${trade.min_level as 'silver'}`),
                  })
                : t('trades.form.minLevelPublic')}
            </Row>
            {(trade.note_ar || trade.note_en) && (
              <Row label={t('trades.detail.notes')}>
                <div className="flex flex-col gap-1">
                  {trade.note_ar && <p dir="rtl">{trade.note_ar}</p>}
                  {trade.note_en && <p dir="ltr">{trade.note_en}</p>}
                </div>
              </Row>
            )}
          </Group>

          <Group title={t('trades.detail.participants')}>
            <Row label={t('trades.detail.participants')}>
              <bdi dir="ltr" className="tabular-nums">
                {trade.participants}
              </bdi>
            </Row>
            <Row label={t('trades.detail.joined')}>
              <Amount value={parseUsdt(trade.joined)} />
            </Row>
            <Row label={t('trades.detail.created')}>
              <LocalTime iso={trade.created_at} locale={locale} />
            </Row>
            {trade.executed_at && (
              <Row label={t('trades.detail.executed')}>
                <LocalTime iso={trade.executed_at} locale={locale} />
              </Row>
            )}
            {trade.cancelled_at && (
              <Row label={t('trades.detail.cancelled')} note={trade.cancel_reason}>
                <LocalTime iso={trade.cancelled_at} locale={locale} />
              </Row>
            )}
          </Group>

          {result && (
            <>
              <Group title={t('trades.result.title')}>
                <Row
                  label={t('trades.result.percent')}
                  {...(trade.corrections > 0 && {
                    note: t('trades.result.corrected', { count: trade.corrections }),
                  })}
                >
                  <bdi dir="ltr" className="tabular-nums" data-testid="trade-result-percent">
                    {`${trade.result_percent}%`}
                  </bdi>
                </Row>
                <Row label={t('trades.result.closedAt')}>
                  <LocalTime iso={trade.closed_at} locale={locale} />
                </Row>
                {trade.over_limit_reason && (
                  <Row label={t('trades.result.overLimitReason')}>
                    <p>{trade.over_limit_reason}</p>
                  </Row>
                )}
                {(trade.result_note_ar || trade.result_note_en) && (
                  <Row label={t('trades.result.notes')}>
                    <div className="flex flex-col gap-1">
                      {trade.result_note_ar && <p dir="rtl">{trade.result_note_ar}</p>}
                      {trade.result_note_en && <p dir="ltr">{trade.result_note_en}</p>}
                    </div>
                  </Row>
                )}
                <Row label={t('trades.proof.list')}>
                  {result.proofs.length === 0 ? (
                    <span data-testid="trade-no-proof">
                      <Tag>{t('trades.proof.missing')}</Tag>
                    </span>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {result.proofs.map((proof, index) => (
                        <li key={proof.object_path}>
                          {proof.url ? (
                            <a
                              href={proof.url}
                              target="_blank"
                              rel="noreferrer"
                              className="underline underline-offset-4"
                              data-testid="trade-proof"
                            >
                              {t('trades.proof.open', { number: index + 1 })}
                            </a>
                          ) : (
                            t('trades.proof.open', { number: index + 1 })
                          )}{' '}
                          <span className="text-sm text-muted-foreground">
                            <LocalTime iso={proof.created_at} locale={locale} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Row>
              </Group>

              {result.failed ? (
                <Notice kind="error" title={t('errors.loadFailed')} />
              ) : (
                <section aria-labelledby="lines-title" className="flex flex-col gap-2">
                  <h2 id="lines-title" className="text-lg font-semibold">
                    {t('trades.result.lines')}
                  </h2>
                  <ResultLines lines={result.lines} mode="close" />
                </section>
              )}

              {result.corrections.length > 0 && (
                <Group title={t('trades.correct.list')}>
                  {result.corrections.map((correction) => (
                    <Row
                      key={correction.version}
                      label={`${correction.result_percent}%`}
                      note={correction.reason}
                    >
                      <LocalTime iso={correction.created_at} locale={locale} />
                    </Row>
                  ))}
                </Group>
              )}
            </>
          )}

          <TradeActions trade={trade} />
          <TradeResultActions trade={trade} />
        </>
      )}
    </>
  );
}
