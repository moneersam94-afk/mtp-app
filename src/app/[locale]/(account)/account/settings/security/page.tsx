import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { SecuritySummary } from '@/components/account/security-summary';
import { SettingsSubHeader } from '@/components/account/settings-frame';
import { GoogleSettings } from '@/components/auth/google-settings';
import { OtherDevices } from '@/components/auth/other-devices';
import { Web3Settings } from '@/components/auth/web3-settings';
import { walletConnectProject, web3Enabled } from '@/lib/auth/web3-settings';
import { withLocale } from '@/lib/auth/paths';
import { PasskeySettings } from '@/components/auth/passkey-settings';
import { PasswordSettings } from '@/components/auth/password-settings';
import { TwoFactorSettings } from '@/components/auth/two-factor-settings';
import { Notice } from '@/components/ui/display';
import { passkeyOrigins } from '@/lib/auth/passkeys';
import { readAccountSummary } from '@/lib/account-summary';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/account/settings/security'>;

/** Each section on its own surface; the summary's links land on it below the top bar. */
const card = 'scroll-mt-24 rounded-2xl bg-card p-5';

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({
    locale: await readLocale(params),
    namespace: 'auth.securityPage',
  });
  return { title: t('title') };
}

/**
 * "Sign-in and security" (task 1.9e): the password, Google, the authenticator app and the
 * other devices, in one place. Every change sends a security notice (the database's own
 * triggers on Supabase Auth's tables).
 */
export default async function SecurityPage({ params }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'auth.securityPage' });
  const back = await getTranslations({ locale, namespace: 'accountHub' });
  const supabase = await supabaseServer();
  const [{ data: claims }, { data, error }, { twoFactor }] = await Promise.all([
    supabase.auth.getClaims(),
    supabase.rpc('get_my_sign_in_methods'),
    readAccountSummary(),
  ]);
  const methods = data?.[0];
  const wallet = web3Enabled() ? await supabase.rpc('get_my_web3_wallet') : null;
  const email = typeof claims?.claims.email === 'string' ? claims.claims.email : '';
  const userId = claims?.claims.sub ?? '';
  // Read on every request, not built in: see GOOGLE_CLIENT_ID in src/env/schema.ts.
  const googleClientId = process.env.GOOGLE_CLIENT_ID || undefined;

  return (
    <>
      <SettingsSubHeader back={back('back')} title={t('title')} intro={t('intro')} />
      {error || !methods ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : (
        <>
          <SecuritySummary
            locale={locale}
            hasPassword={methods.has_password}
            googleEmail={methods.google_email ?? null}
            twoFactor={twoFactor}
          />
          <div id="password" className={card}>
            <PasswordSettings email={email} hasPassword={methods.has_password} />
          </div>
        </>
      )}
      <PasskeySettings origins={passkeyOrigins()} />
      <div id="two-factor" className={card}>
        <TwoFactorSettings />
      </div>
      {methods && !error && (
        <div id="google" className={card}>
          <GoogleSettings
            email={email}
            userId={userId}
            googleEmail={methods.google_email ?? null}
            canUnlink={methods.has_password || methods.has_email}
            {...(googleClientId && { googleClientId })}
          />
        </div>
      )}
      <div className={card}>
        <OtherDevices />
      </div>
      {wallet && !wallet.error && (
        <Web3Settings
          address={wallet.data?.[0]?.address ?? null}
          projectId={walletConnectProject()}
          hasTotp={twoFactor === true}
          signInPath={
            withLocale(locale, '/sign-in') +
            '?next=' +
            encodeURIComponent(withLocale(locale, '/account/settings/security'))
          }
        />
      )}
    </>
  );
}
