import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { ActivityVisibility } from '@/components/account/activity-visibility';
import { AvatarEditor } from '@/components/account/avatar-editor';
import { UsernameForm } from '@/components/account/username-form';
import { SettingsSubHeader } from '@/components/account/settings-frame';
import { Notice } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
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
  const back = await getTranslations({ locale, namespace: 'accountHub' });
  const supabase = await supabaseServer();
  const [profile, claims, activity] = await Promise.all([
    readMyProfile(),
    supabase.auth.getClaims(),
    supabase.rpc('get_my_activity_visibility'),
  ]);
  const userId = claims.data?.claims.sub;
  const { language, profile: messages } = await getMessages();
  const canChange = !profile?.nextChangeAt || new Date(profile.nextChangeAt) <= new Date();

  return (
    <>
      <SettingsSubHeader back={back('back')} title={t('page.title')} />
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
          <section aria-labelledby="username-title" className="flex flex-col gap-2">
            <h2 id="username-title" className="text-lg font-semibold">
              {t('page.usernameTitle')}
            </h2>
            <div className="flex flex-col gap-4 rounded-xl bg-card p-4">
              <div className="flex flex-col gap-1">
                <p className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span>{t('page.current')}</span>
                  <bdi
                    dir="ltr"
                    className="min-w-0 font-semibold wrap-anywhere"
                    data-testid="profile-username"
                  >
                    {profile.username ?? '—'}
                  </bdi>
                </p>
                {canChange ? (
                  <p className="text-sm text-muted-foreground">{t('page.canChange')}</p>
                ) : (
                  profile.nextChangeAt && (
                    <p className="text-sm text-muted-foreground">
                      {t('page.nextChange')}{' '}
                      <span data-testid="profile-next-change">
                        <LocalTime iso={profile.nextChangeAt} locale={locale} />
                      </span>
                    </p>
                  )
                )}
              </div>
              <UsernameForm mode="change" submitLabel={t('page.change')} />
            </div>
          </section>
          {activity.data !== null && !activity.error && (
            <section aria-labelledby="activity-title" className="flex flex-col gap-2">
              <h2 id="activity-title" className="text-lg font-semibold">
                {t('activity.title')}
              </h2>
              <div className="rounded-xl bg-card p-4">
                <ActivityVisibility initial={activity.data} />
              </div>
            </section>
          )}
        </NextIntlClientProvider>
      )}
    </>
  );
}
