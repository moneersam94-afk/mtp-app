import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { TradeForm } from '@/components/admin/trade-form';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { loadAdminTrades } from '@/lib/admin/load';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/trades/new'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('trades.new') };
}

export default async function Page({ params }: PageProps<'/[locale]/admin/trades/new'>) {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  // Reading no trade at all still checks the permission.
  const { instruments, failed } = await loadAdminTrades(0);

  return (
    <>
      <Link
        href="/admin/trades"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t('trades.detail.back')}
      </Link>
      <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('trades.new')}</h1>
      {failed ? (
        <Notice kind="error" title={t('errors.loadFailed')} />
      ) : (
        <TradeForm instruments={instruments} />
      )}
    </>
  );
}
