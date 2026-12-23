import { Spade } from 'lucide-react';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { HelpCard } from '@/components/casino/help-card';
import { LimitsForm } from '@/components/casino/limits-form';
import { ComingSoon } from '@/components/shell/coming-soon';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { screens } from '@/lib/navigation';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/demo/casino/limits'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({
    locale: await readLocale(params),
    namespace: 'casino.safety.limits',
  });
  return { title: t('title') };
}

/** The person's own limits, breaks and self-exclusion for the demo casino. */
export default async function Page({ params }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'casino' });
  const { casino } = await getMessages();
  const { data, error } = await (await supabaseServer()).rpc('get_my_casino_safety');

  // Until the owner has set the casino's values the screen stays as it was.
  if (error?.code === 'PT503') {
    return <ComingSoon locale={locale} screen="demoCasino" copy="casino" icon={Spade} casino />;
  }
  const safety = data?.[0];

  return (
    <>
      <h1 className="text-2xl font-semibold">{t('safety.limits.title')}</h1>
      <Link
        href={screens.demoCasino}
        className="inline-flex min-h-11 w-fit pressable items-center font-semibold underline underline-offset-4"
      >
        {t('safety.limits.back')}
      </Link>
      {error || !safety ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : (
        <NextIntlClientProvider messages={{ casino }}>
          <LimitsForm limits={safety} raiseWait={safety.raise_wait} />
          <HelpCard />
        </NextIntlClientProvider>
      )}
    </>
  );
}
