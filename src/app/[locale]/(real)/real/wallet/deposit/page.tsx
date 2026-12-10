import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { DepositAddress } from '@/components/wallet/deposit-address';
import { WalletSubHeader } from '@/components/wallet/wallet-sub-header';
import { readLocale } from '@/lib/read-locale';

type Props = PageProps<'/[locale]/real/wallet/deposit'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'wallet' });
  return { title: t('deposit.title') };
}

export default async function DepositPage({ params }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'wallet' });
  return (
    <>
      <WalletSubHeader locale={locale} title={t('deposit.title')} id="deposit-title" />
      <DepositAddress locale={locale} />
    </>
  );
}
