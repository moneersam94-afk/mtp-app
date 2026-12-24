import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { ReleaseDepositForm } from '@/components/admin/platform-actions';
import { Amount } from '@/components/ui/amount';
import { Notice, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadHeldDeposits } from '@/lib/admin/platform';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/deposits'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('deposits.title') };
}

const REASONS = [
  'below_minimum',
  'wrong_asset',
  'unknown_address',
  'review_threshold',
  'deposits_closed',
  'account_closed',
] as const;

// Deposits held for the admin (admin powers, part 7): released one by one with a reason and
// a fresh code, through the existing release_held_deposit.
export default async function Page({ params }: PageProps<'/[locale]/admin/deposits'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.deposits' });
  const { deposits, failed } = await loadHeldDeposits();

  return (
    <>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-muted-foreground">{t('lead')}</p>
      {failed && <Notice kind="error" title={t('loadFailed')} />}
      {!failed && deposits.length === 0 && <p className="text-muted-foreground">{t('empty')}</p>}
      <ul className="flex flex-col gap-4" data-testid="held-deposits">
        {deposits.map((d) => (
          <li key={d.id} className="flex flex-col gap-3 rounded-2xl bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {d.amount !== null ? (
                  <Amount value={parseUsdt(d.amount)} />
                ) : (
                  <bdi dir="ltr">
                    {d.reported_amount} {d.currency}
                  </bdi>
                )}
              </span>
              <Tag>
                {(REASONS as readonly string[]).includes(d.hold_reason ?? '')
                  ? t(`reasons.${d.hold_reason as (typeof REASONS)[number]}`)
                  : d.hold_reason}
              </Tag>
            </div>
            <dl className="flex flex-col gap-1 text-sm">
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">{t('account')}</dt>
                <dd>
                  {d.user_id ? (
                    <Link href={`/admin/subscribers/${d.user_id}`} className="underline">
                      <bdi>{d.username ?? d.user_email ?? d.user_id}</bdi>
                    </Link>
                  ) : (
                    t('unknownAccount')
                  )}
                </dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">{t('address')}</dt>
                <dd className="break-all">
                  <bdi dir="ltr">{d.address}</bdi>
                </dd>
              </div>
              {d.tx_hash && (
                <div className="flex flex-wrap gap-x-2">
                  <dt className="text-muted-foreground">{t('tx')}</dt>
                  <dd className="break-all">
                    <bdi dir="ltr">{d.tx_hash}</bdi>
                  </dd>
                </div>
              )}
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">{t('received')}</dt>
                <dd>
                  <LocalTime iso={d.created_at} locale={locale} />
                </dd>
              </div>
            </dl>
            <ReleaseDepositForm deposit={d} />
          </li>
        ))}
      </ul>
    </>
  );
}
