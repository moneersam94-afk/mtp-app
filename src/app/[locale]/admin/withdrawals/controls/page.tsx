import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import {
  Blocked,
  MinimumDeposit,
  PauseAll,
  Senders,
  UserControls,
} from '@/components/admin/withdrawal-controls';
import { WithdrawalNav } from '@/components/admin/withdrawal-nav';
import { Notice } from '@/components/ui/display';
import { loadWithdrawalControls } from '@/lib/admin/load';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/withdrawals/controls'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('withdrawals.controls.title') };
}

export default async function Page({ params }: PageProps<'/[locale]/admin/withdrawals/controls'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.withdrawals' });
  const { controls, pauseVersion, minimumDeposit, failed } = await loadWithdrawalControls();

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('controls.title')}</h1>
        <WithdrawalNav current="controls" />
      </div>
      {(failed || !controls) && <Notice kind="error" title={t('controls.loadFailed')} />}
      {controls && (
        <>
          <PauseAll paused={controls.paused} version={pauseVersion} />
          {minimumDeposit && <MinimumDeposit {...minimumDeposit} />}
          <Senders senders={controls.senders} />
          <Blocked blocked={controls.blocked} />
          <UserControls users={controls.users} />
        </>
      )}
    </>
  );
}
