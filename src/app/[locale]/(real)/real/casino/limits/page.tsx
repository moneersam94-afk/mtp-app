import { Spade } from 'lucide-react';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { HelpCard } from '@/components/casino/help-card';
import { LimitsForm } from '@/components/casino/limits-form';
import { MoneyLimits, type MoneyLimit } from '@/components/casino/money-limits';
import { RealBadge } from '@/components/casino/real-badge';
import { ComingSoon } from '@/components/shell/coming-soon';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { screens } from '@/lib/navigation';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/real/casino/limits'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({
    locale: await readLocale(params),
    namespace: 'casino.safety.limits',
  });
  return { title: t('title') };
}

/** The person's own limits, breaks and self-exclusion, and their money limits, for real money. */
export default async function Page({ params }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'casino' });
  const { casino } = await getMessages();
  const supabase = await supabaseServer();
  const [safetyRead, limitsRead] = await Promise.all([
    supabase.rpc('get_my_casino_safety'),
    supabase.rpc('get_my_casino_money_limits'),
  ]);

  // Until the owner has set the casino's values the screen stays as it was.
  if (safetyRead.error?.code === 'PT503' || limitsRead.error?.code === 'PT503') {
    return <ComingSoon locale={locale} screen="realCasino" copy="casino" icon={Spade} casino />;
  }
  const safety = safetyRead.data?.[0];

  return (
    <>
      <h1 className="text-2xl font-semibold">{t('safety.limits.title')}</h1>
      <RealBadge />
      <Link
        href={screens.realCasino}
        className="inline-flex min-h-11 w-fit pressable items-center font-semibold underline underline-offset-4"
      >
        {t('safety.limits.back')}
      </Link>
      {safetyRead.error || limitsRead.error || !safety ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : (
        <NextIntlClientProvider messages={{ casino }}>
          <MoneyLimits
            limits={(limitsRead.data ?? []) as MoneyLimit[]}
            raiseWait={safety.raise_wait}
          />
          <LimitsForm limits={safety} raiseWait={safety.raise_wait} space="real" />
          <HelpCard />
        </NextIntlClientProvider>
      )}
    </>
  );
}
