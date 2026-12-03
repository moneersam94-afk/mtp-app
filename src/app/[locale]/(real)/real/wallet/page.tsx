import { getTranslations } from 'next-intl/server';

import { screenMetadata } from '@/components/shell/placeholder-screen';
import { DepositAddress } from '@/components/wallet/deposit-address';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('wallet');

// The balances, history and statements come with task 1.4.
export default async function Page({ params }: PageProps<'/[locale]/real/wallet'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'screens.wallet' });

  return (
    <>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <DepositAddress locale={locale} />
    </>
  );
}
