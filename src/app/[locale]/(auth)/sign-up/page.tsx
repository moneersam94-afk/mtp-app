import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';

import { pageTimer } from '@/lib/auth/timing';
import { AuthSwitch } from '@/components/auth/auth-switch';
import { SignInForm } from '@/components/auth/sign-in-form';
import { AFTER_SIGN_IN_PATH, safeNextPath, withLocale } from '@/lib/auth/paths';
import { parseReferralCode, REFERRAL_COOKIE } from '@/lib/auth/referral';
import { walletConnectProject, web3Enabled } from '@/lib/auth/web3-settings';
import { turnstileSiteKey } from '@/lib/auth/turnstile';
import { readLocale } from '@/lib/read-locale';

type Props = PageProps<'/[locale]/sign-up'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'auth.signUp' });
  return { title: t('title') };
}

/**
 * A new account by email (task 1.9e): the address, a password and the referral code, then
 * the 6-digit code that confirms the address. Google makes an account from either page.
 */
export default async function SignUpPage({ params, searchParams }: Props) {
  const elapsed = pageTimer();
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'auth.signUp' });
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

  return (
    <>
      <AuthSwitch locale={locale} current="sign-up" next={next} />
      <div className="flex flex-col gap-1 text-center">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('intro')}</p>
      </div>
      <div className="rounded-2xl bg-card p-5">
        <SignInForm
          serverMs={elapsed()}
          locale={locale}
          mode="sign-up"
          next={next}
          initialStep="start"
          initialReferralCode={referralCode}
          turnstileSiteKey={turnstileSiteKey()}
          web3={web3Enabled()}
          projectId={walletConnectProject()}
          {...(googleClientId && { googleClientId })}
        />
      </div>
    </>
  );
}
