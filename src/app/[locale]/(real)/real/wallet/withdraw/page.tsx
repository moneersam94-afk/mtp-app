import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import {
  AddressSection,
  MyWithdrawals,
  WithdrawForm,
  type AddressRow,
  type Limits,
  type WithdrawalRow,
} from '@/components/wallet/withdraw-forms';
import { Link } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/real/wallet/withdraw'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({
    locale: await readLocale(params),
    namespace: 'wallet.withdraw',
  });
  return { title: t('title') };
}

// Every amount and every rule comes from the database (task 1.8a); the screen only says
// what is possible now, and why not.
export default async function WithdrawPage({ params }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'wallet.withdraw' });
  const supabase = await supabaseServer();
  // The forms run in the browser: they get the shared texts and this screen's own.
  const { language, money, auth, wallet } = await getMessages();

  const [limits, addresses, withdrawals, factors] = await Promise.all([
    supabase.rpc('get_my_withdrawal_limits'),
    supabase.rpc('get_my_withdrawal_addresses'),
    supabase.rpc('get_my_withdrawals'),
    supabase.auth.mfa.listFactors(),
  ]);
  const current = limits.data?.[0] as Limits | undefined;
  const failed = limits.error || addresses.error || withdrawals.error || !current;
  const hasAppCode = (factors.data?.totp.length ?? 0) > 0;

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('intro')}</p>
      </div>
      {failed ? (
        <Notice kind="error" title={t('error')} />
      ) : !current.open ? (
        <Notice title={t('closed')} />
      ) : (
        <NextIntlClientProvider
          messages={{ language, money, auth, wallet: { withdraw: wallet.withdraw } }}
        >
          {!hasAppCode && (
            <Notice kind="error" title={t('twoFactor')}>
              <Link
                href="/account/settings"
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                {t('twoFactorLink')}
              </Link>
            </Notice>
          )}
          <AddressSection
            rows={(addresses.data ?? []) as AddressRow[]}
            limits={current}
            hasAppCode={hasAppCode}
          />
          <WithdrawForm
            limits={current}
            hasAppCode={hasAppCode}
            address={
              ((addresses.data ?? []) as AddressRow[]).find((row) => row.status === 'approved')
                ?.address ?? null
            }
          />
          <MyWithdrawals rows={(withdrawals.data ?? []) as WithdrawalRow[]} />
        </NextIntlClientProvider>
      )}
      <div>
        <Link href="/real/wallet" className={buttonStyles({ variant: 'secondary' })}>
          {t('back')}
        </Link>
      </div>
    </>
  );
}
