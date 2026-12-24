import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { HouseCorrectionForm } from '@/components/admin/house-actions';
import { Notice } from '@/components/ui/display';
import { Group, Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadHousePosition } from '@/lib/admin/house';
import { decimalText } from '@/lib/admin/house-settings';
import { readLocale } from '@/lib/read-locale';
import type { Json } from '@/types/database';

/** Whether a time from the database is still ahead. */
function isAhead(iso: string | null): boolean {
  return iso !== null && new Date(iso).getTime() > Date.now();
}

function positionId(value: string): number {
  if (!/^[1-9][0-9]{0,15}$/.test(value)) notFound();
  return Number(value);
}

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/house/positions/[id]'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('house.position.title') };
}

/** A stored record (a price check, a candle, an order) as it was kept, field by field. */
function Evidence({ title, record }: { title: string; record: Record<string, Json> | null }) {
  if (!record) return null;
  return (
    <details className="rounded-xl bg-muted p-3">
      <summary className="cursor-pointer font-semibold">{title}</summary>
      <dl dir="ltr" className="mt-2 flex flex-col gap-1 text-sm">
        {Object.entries(record).map(([key, value]) => (
          <div key={key} className="flex flex-wrap gap-x-4">
            <dt className="text-muted-foreground">{key}</dt>
            <dd className="wrap-anywhere tabular-nums">
              {value === null
                ? '—'
                : typeof value === 'object'
                  ? JSON.stringify(value)
                  : String(value)}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

// One position's whole record, for a dispute (rules 9.4): the opening, each close with both
// sources' prices or the minute's candles, and any correction, with the correction form while
// the window is open.
export default async function Page({ params }: PageProps<'/[locale]/admin/house/positions/[id]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.house' });
  const { admin, auth } = await getMessages();
  const { record, failed } = await loadHousePosition(positionId((await params).id));
  if (!record && !failed) notFound();

  return (
    <>
      <Link href="/admin/house" className="text-tint underline underline-offset-4">
        {t('position.back')}
      </Link>
      {failed || !record ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : (
        <>
          <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">
            <bdi dir="ltr">
              #{record.position.id} {record.position.symbol}
            </bdi>{' '}
            · {t(`side.${record.position.side}`)} ×{record.position.leverage}
          </h1>
          <Group title={t('position.opening')}>
            <Row label={t('position.user')}>
              <bdi dir="ltr">{record.username ?? '—'}</bdi>
            </Row>
            <Row label={t('margin')}>
              <bdi dir="ltr">{decimalText(record.position.initial_margin)}</bdi>
            </Row>
            <Row
              label={t('entry')}
              note={t('position.spread', { spread: decimalText(record.position.spread_percent) })}
            >
              <bdi dir="ltr">{decimalText(record.position.entry_price)}</bdi>
            </Row>
            <Row label={t('position.opened')}>
              <LocalTime iso={record.position.opened_at} locale={locale} />
            </Row>
            <Row label={t('position.status')}>{record.position.status}</Row>
          </Group>
          <Evidence title={t('position.openCheck')} record={record.open_check} />
          <Evidence title={t('position.openCandle')} record={record.open_candle} />
          <Evidence title={t('position.order')} record={record.order} />
          <Evidence title={t('position.raw')} record={record.position} />

          <NextIntlClientProvider messages={{ admin, auth }}>
            {record.closes.length === 0 && (
              <p className="text-muted-foreground">{t('position.noCloses')}</p>
            )}
            {record.closes.map((close) => {
              const open = !close.correction && isAhead(close.correctable_until);
              return (
                <section
                  key={close.id}
                  aria-labelledby={`close-${close.id}`}
                  className="flex flex-col gap-3 rounded-2xl bg-card p-5"
                >
                  <h2 id={`close-${close.id}`} className="text-lg font-semibold">
                    {t('position.close', { id: close.id })} ·{' '}
                    {t(
                      `closeReason.${close.reason as 'manual' | 'stop_loss' | 'take_profit' | 'stop_out'}`,
                    )}
                  </h2>
                  <p>
                    {t('position.closeLine', {
                      price: decimalText(close.price),
                      pnl: decimalText(close.pnl),
                      margin: decimalText(close.margin),
                    })}{' '}
                    · <LocalTime iso={close.created_at} locale={locale} />
                  </p>
                  <Evidence title={t('position.closeCheck')} record={close.check} />
                  <Evidence title={t('position.closeCandle')} record={close.candle} />
                  {close.correction ? (
                    <Notice
                      title={t('position.corrected', {
                        difference: decimalText(close.correction.difference),
                        moved: decimalText(close.correction.moved),
                        bears: decimalText(close.correction.house_bears),
                      })}
                    >
                      <Evidence title={t('position.correctionRecord')} record={close.correction} />
                    </Notice>
                  ) : open ? (
                    <>
                      <p className="text-sm text-muted-foreground">
                        {t('position.correctableUntil')}{' '}
                        <LocalTime iso={close.correctable_until as string} locale={locale} />
                      </p>
                      <HouseCorrectionForm closeId={Number(close.id)} />
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">{t('position.notCorrectable')}</p>
                  )}
                </section>
              );
            })}
          </NextIntlClientProvider>
        </>
      )}
    </>
  );
}
