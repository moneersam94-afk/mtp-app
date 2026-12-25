import type { Metadata, Route } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { cache } from 'react';

import { UsernameForm } from '@/components/account/username-form';
import { SetPasswordForm } from '@/components/auth/set-password-form';
import { SignOutButton } from '@/components/auth/sign-out-button';
import { Notice } from '@/components/ui/display';
import { AFTER_SIGN_IN_PATH, safeNextPath, withLocale } from '@/lib/auth/paths';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/welcome'>;

/** What the signed-in account still has to set up; null when it cannot be read. */
const readSetup = cache(async () => {
  const supabase = await supabaseServer();
  const [{ data: claims }, { data, error }] = await Promise.all([
    supabase.auth.getClaims(),
    supabase.rpc('get_my_account_setup'),
  ]);
  const row = data?.[0];
  if (error || !row) return null;
  return {
    email: typeof claims?.claims.email === 'string' ? claims.claims.email : '',
    username: row.username ?? null,
    needsPassword: row.needs_password,
  };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'profile' });
  const setup = await readSetup();
  if (setup?.needsPassword) {
    const auth = await getTranslations({ locale, namespace: 'auth.password' });
    return { title: auth('setTitle') };
  }
  return { title: t('welcome.title') };
}

/**
 * The first steps after signing in, before anything else. An email account made before
 * passwords chooses one (task 1.9e); then every account chooses a username (task 1.9c).
 * The proxy sends here every account with one of them missing.
 */
export default async function WelcomePage({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'profile' });
  const auth = await getTranslations({ locale, namespace: 'auth.password' });
  const query = await searchParams;
  const next = safeNextPath(String(query.next ?? '')) ?? withLocale(locale, AFTER_SIGN_IN_PATH);
  const setup = await readSetup();
  // Nothing left to do here. The path was checked by safeNextPath.
  if (setup?.username && !setup.needsPassword) redirect(next as Route);
  const { language, profile: messages } = await getMessages();

  if (setup?.needsPassword) {
    return (
      <>
        <div className="flex flex-col gap-1 text-center">
          <h1 className="text-2xl font-semibold">{auth('setTitle')}</h1>
          <p className="text-muted-foreground">{auth('setIntro')}</p>
        </div>
        <div className="rounded-2xl bg-card p-5">
          <SetPasswordForm email={setup.email} />
        </div>
        <div className="flex justify-center">
          <SignOutButton locale={locale} />
        </div>
      </>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-1 text-center">
        <h1 className="text-2xl font-semibold">{t('welcome.title')}</h1>
        <p className="text-muted-foreground">{t('welcome.intro')}</p>
      </div>
      {setup ? (
        <div className="rounded-2xl bg-card p-5">
          <NextIntlClientProvider messages={{ language, profile: messages }}>
            <UsernameForm mode="choose" next={next} submitLabel={t('welcome.submit')} askActivity />
          </NextIntlClientProvider>
        </div>
      ) : (
        <Notice kind="error" title={t('page.loadFailed')} />
      )}
      <div className="flex justify-center">
        <SignOutButton locale={locale} />
      </div>
    </>
  );
}
