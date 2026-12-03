import { getTranslations } from 'next-intl/server';

import { SignOutButton } from '@/components/auth/sign-out-button';
import { TwoFactorSettings } from '@/components/auth/two-factor-settings';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('settings');

export default async function Page({ params }: PageProps<'/[locale]/account/settings'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'screens.settings' });

  return (
    <>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <TwoFactorSettings />
      <div>
        <SignOutButton locale={locale} />
      </div>
    </>
  );
}
