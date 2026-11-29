import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { NavLinks } from '@/components/shell/nav-links';
import { accountScreens, type AccountScreen } from '@/lib/navigation';
import { readLocale } from '@/lib/read-locale';

type Props = PageProps<'/[locale]/account'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'shell' });
  return { title: t('account') };
}

export default async function AccountPage({ params }: Props) {
  const t = await getTranslations({ locale: await readLocale(params) });

  return (
    <>
      <h1 className="text-2xl font-semibold">{t('shell.account')}</h1>
      <nav aria-label={t('shell.accountNavigation')}>
        <NavLinks
          variant="list"
          items={(Object.keys(accountScreens) as AccountScreen[]).map((screen) => ({
            screen,
            label: t(`screens.${screen}.title`),
          }))}
        />
      </nav>
    </>
  );
}
