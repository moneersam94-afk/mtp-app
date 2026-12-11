import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { PreferenceSwitch } from '@/components/notifications/preference-switch';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import { Switch } from '@/components/ui/field';
import { Group } from '@/components/ui/list';
import { Link } from '@/i18n/navigation';
import { comingChannels, notificationChannels, preferenceCategories } from '@/lib/notifications';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/account/notifications/preferences'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({
    locale: await readLocale(params),
    namespace: 'notifications.preferences',
  });
  return { title: t('title') };
}

// Which notifications reach this account, and where (task 1.10a). Security and money are
// always on; email and push arrive with tasks 1.10b and 1.10c.
export default async function NotificationPreferencesPage({ params }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'notifications' });
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_my_notification_preferences');
  const { notifications: messages } = await getMessages();
  const find = (category: string, channel: string) =>
    data?.find((row) => row.category === category && row.channel === channel);

  return (
    <>
      <h1 className="text-xl font-semibold">{t('preferences.title')}</h1>
      <p className="text-muted-foreground">{t('preferences.intro')}</p>
      {error || !data ? (
        <Notice kind="error" title={t('preferences.loadFailed')} />
      ) : (
        <NextIntlClientProvider messages={{ notifications: { preferences: messages.preferences } }}>
          {preferenceCategories.map((category) => {
            const locked = find(category, 'in_app')?.locked ?? false;
            return (
              <div key={category} data-testid="preference-group" data-category={category}>
                <Group title={t(`categories.${category}`)}>
                  {locked && (
                    <p
                      className="pt-3 text-sm text-muted-foreground"
                      data-testid="preference-locked"
                    >
                      {t('preferences.locked')}
                    </p>
                  )}
                  {notificationChannels.map((channel) => {
                    const coming = comingChannels.includes(channel);
                    const label = coming
                      ? `${t(`channels.${channel}`)} (${t('preferences.soon')})`
                      : t(`channels.${channel}`);
                    return locked || coming ? (
                      <Switch
                        key={channel}
                        label={label}
                        checked={locked && !coming}
                        disabled
                        readOnly
                        data-testid="preference-switch"
                        data-category={category}
                        data-channel={channel}
                      />
                    ) : (
                      <PreferenceSwitch
                        key={channel}
                        category={category}
                        channel={channel}
                        label={label}
                        initial={find(category, channel)?.enabled ?? true}
                      />
                    );
                  })}
                </Group>
              </div>
            );
          })}
        </NextIntlClientProvider>
      )}
      <div>
        <Link href="/account/notifications" className={buttonStyles({ variant: 'secondary' })}>
          {t('preferences.back')}
        </Link>
      </div>
    </>
  );
}
