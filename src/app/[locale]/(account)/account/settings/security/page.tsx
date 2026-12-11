import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { GoogleSettings } from '@/components/auth/google-settings';
import { OtherDevices } from '@/components/auth/other-devices';
import { PasswordSettings } from '@/components/auth/password-settings';
import { TwoFactorSettings } from '@/components/auth/two-factor-settings';
import { Notice } from '@/components/ui/display';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/account/settings/security'>;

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
  const supabase = await supabaseServer();
  const [{ data: claims }, { data, error }] = await Promise.all([
    supabase.auth.getClaims(),
    supabase.rpc('get_my_sign_in_methods'),
  ]);
  const methods = data?.[0];
  const email = typeof claims?.claims.email === 'string' ? claims.claims.email : '';
  const userId = claims?.claims.sub ?? '';
  // Read on every request, not built in: see GOOGLE_CLIENT_ID in src/env/schema.ts.
  const googleClientId = process.env.GOOGLE_CLIENT_ID || undefined;

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('intro')}</p>
      </div>
      {error || !methods ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : (
        <>
          <PasswordSettings email={email} hasPassword={methods.has_password} />
          <GoogleSettings
            email={email}
            userId={userId}
            googleEmail={methods.google_email ?? null}
            canUnlink={methods.has_password || methods.has_email}
            {...(googleClientId && { googleClientId })}
          />
        </>
      )}
      <TwoFactorSettings />
      <OtherDevices />
    </>
  );
}
