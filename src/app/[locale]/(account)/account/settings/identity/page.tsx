import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { IdentityForm } from '@/components/account/identity-form';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import { Group, Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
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
  const supabase = await supabaseServer();
  const { language, identity } = await getMessages();

  const [kyc, claims] = await Promise.all([supabase.rpc('get_my_kyc'), supabase.auth.getClaims()]);
  const current = kyc.data?.[0];
  const userId = claims.data?.claims.sub;
  const status = (current?.status ?? 'unverified') as KycStatus;

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('intro')}</p>
      </div>
      {kyc.error || !current || !userId ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : current.daily_limit === null ? (
        <Notice title={t('closed')} />
      ) : (
        <>
          <Group>
            <Row label={t('statusLabel')}>
              <span data-testid="identity-status" data-status={status}>
                {t(`status.${status}`)}
              </span>
            </Row>
            {current.submitted_at && status !== 'unverified' && (
              <Row label={t('submittedAt')}>
                <LocalTime iso={current.submitted_at} locale={locale} />
              </Row>
            )}
          </Group>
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
      <div>
        <Link href="/account/settings" className={buttonStyles({ variant: 'secondary' })}>
          {t('back')}
        </Link>
      </div>
    </>
  );
}
