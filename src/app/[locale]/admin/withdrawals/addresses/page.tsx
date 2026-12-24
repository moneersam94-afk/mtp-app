import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { AddressRequests } from '@/components/admin/withdrawal-controls';
import { WithdrawalNav } from '@/components/admin/withdrawal-nav';
import { Notice } from '@/components/ui/display';
import { loadAddressRequests } from '@/lib/admin/load';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/withdrawals/addresses'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('withdrawals.addresses.title') };
}

export default async function Page({ params }: PageProps<'/[locale]/admin/withdrawals/addresses'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.withdrawals' });
  const { requests, failed } = await loadAddressRequests();

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('addresses.title')}</h1>
        <WithdrawalNav current="addresses" />
      </div>
      {failed && <Notice kind="error" title={t('loadFailed')} />}
      <AddressRequests requests={requests} />
    </>
  );
}
