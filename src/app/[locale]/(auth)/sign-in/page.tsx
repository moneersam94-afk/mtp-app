import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';

import { pageTimer } from '@/lib/auth/timing';
import { AuthSwitch } from '@/components/auth/auth-switch';
import { SignInForm } from '@/components/auth/sign-in-form';
import { AFTER_SIGN_IN_PATH, safeNextPath, withLocale } from '@/lib/auth/paths';
import { passkeyOrigins } from '@/lib/auth/passkeys';
import { parseReferralCode, REFERRAL_COOKIE } from '@/lib/auth/referral';
import { walletConnectProject, web3Enabled } from '@/lib/auth/web3-settings';
import { turnstileSiteKey } from '@/lib/auth/turnstile';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/sign-in'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'auth.signIn' });
  return { title: t('title') };
}

export default async function SignInPage({ params, searchParams }: Props) {
  const elapsed = pageTimer();
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'auth.signIn' });
  const query = await searchParams;
  const next = safeNextPath(String(query.next ?? '')) ?? withLocale(locale, AFTER_SIGN_IN_PATH);
  // An invitation link that opens this page directly: its cookie arrives only with the
  // next request, so the code is read from the address too.
  const referralCode =
    parseReferralCode(String(query.ref ?? '')) ??
    parseReferralCode((await cookies()).get(REFERRAL_COOKIE)?.value) ??
    '';

  // Read on every request, not built in: see GOOGLE_CLIENT_ID in src/env/schema.ts.
  const googleClientId = process.env.GOOGLE_CLIENT_ID || undefined;

  // The proxy sends a signed-in visitor here only when the account still needs its
  // authenticator code, so the form starts at that step.
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getClaims();
  const needsSecondFactor = Boolean(data?.claims);

  return (
    <>
      {/* Half signed in already (the authenticator code is next): no switching away. */}
      {!needsSecondFactor && <AuthSwitch locale={locale} current="sign-in" next={next} />}
      <div className="flex flex-col gap-1 text-center">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        {!needsSecondFactor && <p className="text-muted-foreground">{t('intro')}</p>}
      </div>
      <div className="rounded-2xl bg-card p-5">
        <SignInForm
          serverMs={elapsed()}
          locale={locale}
          mode="sign-in"
          next={next}
          initialStep={needsSecondFactor ? 'second-factor' : 'start'}
          initialReferralCode={referralCode}
          turnstileSiteKey={turnstileSiteKey()}
          web3={web3Enabled()}
          projectId={walletConnectProject()}
          passkeyOrigins={passkeyOrigins()}
          {...(googleClientId && { googleClientId })}
        />
      </div>
    </>
  );
}
