import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import {
  BatchList,
  BatchMaker,
  InFlight,
  ReviewQueue,
  TxidForm,
} from '@/components/admin/withdrawal-actions';
import { WithdrawalNav } from '@/components/admin/withdrawal-nav';
import { Notice } from '@/components/ui/display';
import { loadAdminWithdrawals } from '@/lib/admin/load';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/withdrawals'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('withdrawals.title') };
}

export default async function Page({ params }: PageProps<'/[locale]/admin/withdrawals'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.withdrawals' });
  const { withdrawals, batches, failed } = await loadAdminWithdrawals();
  const by = (...statuses: string[]) =>
    withdrawals.filter((row) => statuses.includes(row.status)).sort((a, b) => a.id - b.id);

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('title')}</h1>
        <p className="text-muted-foreground">{t('intro')}</p>
        <WithdrawalNav current="queue" />
      </div>
      {failed && <Notice kind="error" title={t('loadFailed')} />}
      <ReviewQueue rows={by('pending')} />
      <BatchMaker rows={by('approved')} />
      <BatchList batches={batches} />
      <TxidForm />
      <InFlight rows={by('in_batch', 'broadcast')} />
    </>
  );
}
