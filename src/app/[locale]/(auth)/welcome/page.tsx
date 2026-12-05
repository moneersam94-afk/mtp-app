import type { Metadata, Route } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';

import { UsernameForm } from '@/components/account/username-form';
import { SignOutButton } from '@/components/auth/sign-out-button';
import { Notice } from '@/components/ui/display';
import { AFTER_SIGN_IN_PATH, safeNextPath, withLocale } from '@/lib/auth/paths';
import { readMyProfile } from '@/lib/my-profile';
import { readLocale } from '@/lib/read-locale';

type Props = PageProps<'/[locale]/welcome'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'profile' });
  return { title: t('welcome.title') };
}

/**
 * The first step after the first sign-in (task 1.9c): every account chooses a username
 * before anything else. The proxy sends here every account without one.
 */
export default async function WelcomePage({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'profile' });
  const query = await searchParams;
  const next = safeNextPath(String(query.next ?? '')) ?? withLocale(locale, AFTER_SIGN_IN_PATH);
  const profile = await readMyProfile();
  // Already chosen: nothing to do here. The path was checked by safeNextPath.
  if (profile?.username) redirect(next as Route);
  const { language, profile: messages } = await getMessages();

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{t('welcome.title')}</h1>
        <p className="text-muted-foreground">{t('welcome.intro')}</p>
      </div>
      {profile ? (
        <NextIntlClientProvider messages={{ language, profile: messages }}>
          <UsernameForm mode="choose" next={next} submitLabel={t('welcome.submit')} />
        </NextIntlClientProvider>
      ) : (
        <Notice kind="error" title={t('page.loadFailed')} />
      )}
      <div>
        <SignOutButton locale={locale} />
      </div>
    </>
  );
}
