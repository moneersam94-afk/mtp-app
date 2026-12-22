import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { DemoInstrumentForm } from '@/components/admin/demo-instrument-form';
import { DemoNoteForm, DemoSettingsForm } from '@/components/admin/demo-settings-form';
import { Notice } from '@/components/ui/display';
import { loadDemoAdmin } from '@/lib/admin/demo';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/demo'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('demo.title') };
}

// The demo account's values (redesign step 9a). Each change goes through set_settings or
// admin_set_site_text, which check the permission and a fresh code again.
export default async function Page({ params }: PageProps<'/[locale]/admin/demo'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const { admin, auth } = await getMessages();
  const { settings, versions, note, instruments, failed } = await loadDemoAdmin();
  const summaryOpen =
    settings['demo.summary_after_trades'] !== null &&
    settings['demo.summary_amount'] !== null &&
    note !== null;
  const tradingOpen =
    settings['demo.stop_out_percent'] !== null && settings['demo.max_open_positions'] !== null;
  const ordersOpen = tradingOpen && settings['demo.pending_order_days'] !== null;

  return (
    <>
      <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('demo.title')}</h1>
      <p className="text-muted-foreground">{t('demo.intro')}</p>
      {failed ? (
        <Notice kind="error" title={t('errors.loadFailed')} />
      ) : (
        <NextIntlClientProvider messages={{ admin, auth }}>
          <p data-testid="demo-summary-state" className="rounded-xl bg-card p-4 font-semibold">
            {summaryOpen ? t('demo.state.open') : t('demo.state.closed')}
          </p>
          <p data-testid="demo-trading-state" className="rounded-xl bg-card p-4 font-semibold">
            {tradingOpen ? t('demo.state.tradingOpen') : t('demo.state.tradingClosed')}
          </p>
          <p data-testid="demo-orders-state" className="rounded-xl bg-card p-4 font-semibold">
            {ordersOpen ? t('demo.state.ordersOpen') : t('demo.state.ordersClosed')}
          </p>
          <section
            aria-labelledby="demo-settings-title"
            className="flex flex-col gap-4 rounded-2xl bg-card p-5"
          >
            <h2 id="demo-settings-title" className="text-lg font-semibold">
              {t('demo.settings.title')}
            </h2>
            <DemoSettingsForm current={settings} versions={versions} />
          </section>
          <section
            aria-labelledby="demo-instruments-title"
            className="flex flex-col gap-4 rounded-2xl bg-card p-5"
          >
            <h2 id="demo-instruments-title" className="text-lg font-semibold">
              {t('demo.instruments.title')}
            </h2>
            <p className="text-muted-foreground">{t('demo.instruments.intro')}</p>
            {instruments.map((instrument) => (
              <div
                key={instrument.symbol}
                className="flex flex-col gap-3 border-t border-border pt-4"
              >
                <h3 className="flex flex-wrap items-baseline justify-between gap-2 font-semibold">
                  <bdi dir="ltr">{instrument.symbol}</bdi>
                  <span className="text-sm font-normal text-muted-foreground">
                    {t('demo.instruments.openPositions', { count: instrument.open_positions })}
                  </span>
                </h3>
                <DemoInstrumentForm current={instrument} />
              </div>
            ))}
          </section>
          <section
            aria-labelledby="demo-note-title"
            className="flex flex-col gap-4 rounded-2xl bg-card p-5"
          >
            <h2 id="demo-note-title" className="text-lg font-semibold">
              {t('demo.note.title')}
            </h2>
            <p className="text-muted-foreground">{t('demo.note.intro')}</p>
            <DemoNoteForm current={note} />
          </section>
        </NextIntlClientProvider>
      )}
    </>
  );
}
