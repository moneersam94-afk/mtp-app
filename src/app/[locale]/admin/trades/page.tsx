import type { Metadata } from 'next';
import { Plus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { InstrumentSwitches } from '@/components/admin/instrument-switches';
import { PhaseTag } from '@/components/admin/phase-tag';
import { Amount } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { DataTable, Notice, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadAdminTrades } from '@/lib/admin/load';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/trades'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('trades.title') };
}

export default async function Page({ params }: PageProps<'/[locale]/admin/trades'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const { trades, instruments, failed } = await loadAdminTrades();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('trades.title')}</h1>
        <Link href="/admin/trades/new" className={buttonStyles()}>
          <Plus aria-hidden="true" className="size-5 shrink-0" />
          {t('trades.new')}
        </Link>
      </div>

      {failed && <Notice kind="error" title={t('errors.loadFailed')} />}

      {!failed && trades.length === 0 && (
        <p className="text-muted-foreground">{t('trades.empty')}</p>
      )}

      {trades.length > 0 && (
        <DataTable
          caption={t('trades.list')}
          columns={[
            { key: 'code', label: t('trades.columns.code') },
            { key: 'instrument', label: t('trades.columns.instrument') },
            { key: 'phase', label: t('trades.columns.phase') },
            { key: 'joined', label: t('trades.columns.joined'), numeric: true },
            { key: 'cap', label: t('trades.columns.cap'), numeric: true },
            { key: 'closes', label: t('trades.columns.closes'), date: true },
          ]}
          rows={trades.map((trade) => ({
            id: String(trade.id),
            cells: {
              code: (
                <Link
                  href={`/admin/trades/${trade.id}`}
                  className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
                  data-testid="trade-link"
                >
                  <bdi dir="ltr">{trade.code}</bdi>
                </Link>
              ),
              instrument: <bdi dir="ltr">{trade.instrument}</bdi>,
              phase: (
                <span className="inline-flex flex-wrap gap-1">
                  <PhaseTag phase={trade.phase} />
                  {trade.phase === 'closed' && trade.proofs === 0 && (
                    <span data-testid="trade-awaiting-proof">
                      <Tag>{t('trades.proof.missing')}</Tag>
                    </span>
                  )}
                </span>
              ),
              joined: <Amount value={parseUsdt(trade.joined)} />,
              cap: <Amount value={parseUsdt(trade.cap)} />,
              closes: <LocalTime iso={trade.entry_closes_at} locale={locale} />,
            },
          }))}
        />
      )}

      <InstrumentSwitches instruments={instruments} />
    </>
  );
}
