import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { IdentityForm } from '@/components/account/identity-form';
import { IdentitySteps } from '@/components/account/identity-steps';
import { SettingsSubHeader } from '@/components/account/settings-frame';
import { Notice } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { countryOptions, type KycStatus } from '@/lib/kyc';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/account/settings/identity'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'identity' });
  return { title: t('title') };
}

// Where the user stands with identity verification (task 1.9), and the form when a new
// submission can be sent. The database decides; the screen only says why not.
export default async function IdentityPage({ params }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'identity' });
  const back = await getTranslations({ locale, namespace: 'accountHub' });
  const supabase = await supabaseServer();
  const { language, identity } = await getMessages();

  const [kyc, claims] = await Promise.all([supabase.rpc('get_my_kyc'), supabase.auth.getClaims()]);
  const current = kyc.data?.[0];
  const userId = claims.data?.claims.sub;
  const status = (current?.status ?? 'unverified') as KycStatus;

  return (
    <>
      <SettingsSubHeader back={back('back')} title={t('title')} intro={t('intro')} />
      {kyc.error || !current || !userId ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : current.daily_limit === null ? (
        <Notice title={t('closed')} />
      ) : (
        <>
          <IdentitySteps locale={locale} status={status} />
          {current.submitted_at && status !== 'unverified' && (
            <p className="px-1 text-sm text-muted-foreground">
              {t('submittedAt')}: <LocalTime iso={current.submitted_at} locale={locale} />
            </p>
          )}
          {status === 'in_review' && <Notice title={t('inReview')} />}
          {status === 'approved' && <Notice title={t('approved')} />}
          {(status === 'rejected' || status === 'revoked') && (
            <Notice kind="error" title={t(status === 'rejected' ? 'rejected' : 'revoked')}>
              {current.reason && <span data-testid="identity-reason">{current.reason}</span>}
            </Notice>
          )}
          {current.can_submit ? (
            <NextIntlClientProvider messages={{ language, identity }}>
              <IdentityForm
                userId={userId}
                today={new Date().toISOString().slice(0, 10)}
                countries={countryOptions(locale)}
              />
            </NextIntlClientProvider>
          ) : (
            status !== 'in_review' &&
            status !== 'approved' && (
              <Notice title={t('dailyLimit', { limit: current.daily_limit })} />
            )
          )}
        </>
      )}
    </>
  );
}
