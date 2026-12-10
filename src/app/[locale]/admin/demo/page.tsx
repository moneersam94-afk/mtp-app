import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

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
  const { settings, note, failed } = await loadDemoAdmin();
  const summaryOpen =
    settings['demo.summary_after_trades'] !== null &&
    settings['demo.summary_amount'] !== null &&
    note !== null;

  return (
    <>
      <h1 className="text-xl font-semibold">{t('demo.title')}</h1>
      <p className="text-muted-foreground">{t('demo.intro')}</p>
      {failed ? (
        <Notice kind="error" title={t('errors.loadFailed')} />
      ) : (
        <NextIntlClientProvider messages={{ admin, auth }}>
          <p data-testid="demo-summary-state" className="rounded-xl bg-card p-4 font-semibold">
            {summaryOpen ? t('demo.state.open') : t('demo.state.closed')}
          </p>
          <section
            aria-labelledby="demo-settings-title"
            className="flex flex-col gap-4 rounded-2xl bg-card p-5"
          >
            <h2 id="demo-settings-title" className="text-lg font-semibold">
              {t('demo.settings.title')}
            </h2>
            <DemoSettingsForm current={settings} />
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
