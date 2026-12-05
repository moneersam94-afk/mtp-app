import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { AvatarEditor } from '@/components/account/avatar-editor';
import { UsernameForm } from '@/components/account/username-form';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import { Group, Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { readMyProfile } from '@/lib/my-profile';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/account/settings/profile'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'profile' });
  return { title: t('page.title') };
}

// The account's username and picture (task 1.9c). The database decides when the name may
// change; the page only shows when.
export default async function ProfilePage({ params }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'profile' });
  const supabase = await supabaseServer();
  const [profile, claims] = await Promise.all([readMyProfile(), supabase.auth.getClaims()]);
  const userId = claims.data?.claims.sub;
  const { language, profile: messages } = await getMessages();
  const canChange = !profile?.nextChangeAt || new Date(profile.nextChangeAt) <= new Date();

  return (
    <>
      <h1 className="text-xl font-semibold">{t('page.title')}</h1>
      {!profile || !userId ? (
        <Notice kind="error" title={t('page.loadFailed')} />
      ) : (
        <NextIntlClientProvider messages={{ language, profile: messages }}>
          <section className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{t('picture.title')}</h2>
            <div className="rounded-xl bg-card p-4">
              <AvatarEditor
                userId={userId}
                username={profile.username}
                path={profile.avatarPath}
                url={profile.avatarUrl}
              />
            </div>
          </section>
          <Group title={t('page.usernameTitle')}>
            <Row label={t('page.current')}>
              <span dir="ltr" data-testid="profile-username">
                {profile.username ?? '—'}
              </span>
            </Row>
            {!canChange && profile.nextChangeAt && (
              <Row label={t('page.nextChange')}>
                <span data-testid="profile-next-change">
                  <LocalTime iso={profile.nextChangeAt} locale={locale} />
                </span>
              </Row>
            )}
          </Group>
          {canChange && <p className="text-muted-foreground">{t('page.canChange')}</p>}
          <div className="rounded-xl bg-card p-4">
            <UsernameForm mode="change" submitLabel={t('page.change')} />
          </div>
        </NextIntlClientProvider>
      )}
      <div>
        <Link href="/account/settings" className={buttonStyles({ variant: 'secondary' })}>
          {t('page.back')}
        </Link>
      </div>
    </>
  );
}
