import { getTranslations } from 'next-intl/server';

import { AccountCard } from '@/components/account/account-card';
import { SettingsNav } from '@/components/account/settings-nav';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { readAccountSummary } from '@/lib/account-summary';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('settings');

/**
 * The account screen (redesign step 10): who is signed in on the brand card, their level and
 * team rank, then every section of the account. On large screens the groups sit two by two;
 * the reading order stays the same.
 */
export default async function Page({ params }: PageProps<'/[locale]/account/settings'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale });
  const summary = await readAccountSummary();

  return (
    <>
      <h1 className="text-2xl font-semibold">{t('screens.settings.title')}</h1>
      <AccountCard locale={locale} summary={summary} />
      <SettingsNav locale={locale} summary={summary} wide />
    </>
  );
}
