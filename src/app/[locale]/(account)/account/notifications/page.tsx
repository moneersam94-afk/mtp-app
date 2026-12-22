import { Settings2 } from 'lucide-react';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { NotificationList } from '@/components/notifications/notification-list';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import {
  isNotificationCategory,
  NOTIFICATION_PAGE_SIZE,
  notificationCategories,
} from '@/lib/notifications';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

type Props = PageProps<'/[locale]/account/notifications'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'screens' });
  return { title: t('notifications.title') };
}

const filterClass =
  'pressable inline-flex min-h-11 shrink-0 items-center rounded-full px-4 hover:bg-muted aria-[current=page]:bg-tint aria-[current=page]:text-on-tint';

// The notification center (task 1.10a): everything the platform told this account, newest
// first, by category. The database decides what is in it and what was read.
export default async function NotificationsPage({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'notifications' });
  const wanted = (await searchParams).category;
  const category = isNotificationCategory(wanted) ? wanted : null;
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_my_notifications', {
    p_limit: NOTIFICATION_PAGE_SIZE,
    ...(category && { p_category: category }),
  });
  const { notifications: messages } = await getMessages();
  const rows = (data ?? []).map((row) => ({
    id: row.id,
    event: row.event,
    category: row.category,
    payload: row.payload,
    createdAt: row.created_at,
    readAt: row.read_at ?? null,
  }));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('center.title')}</h1>
        <Link
          href="/account/settings/notifications"
          className="inline-flex min-h-11 pressable items-center gap-2 rounded-md px-2 hover:bg-muted"
          data-testid="notification-preferences-link"
        >
          <Settings2 aria-hidden="true" className="size-5" />
          {t('center.preferences')}
        </Link>
      </div>
      <nav aria-label={t('center.filter')} className="-mx-4 scrollbar-none overflow-x-auto px-4">
        <ul className="flex gap-1">
          {[null, ...notificationCategories].map((item) => (
            <li key={item ?? 'all'}>
              <Link
                href={
                  item
                    ? { pathname: '/account/notifications', query: { category: item } }
                    : '/account/notifications'
                }
                aria-current={item === category ? 'page' : undefined}
                className={cn(filterClass)}
                data-testid="notification-filter"
                data-category={item ?? 'all'}
              >
                {item ? t(`categories.${item}`) : t('center.all')}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {error ? (
        <Notice kind="error" title={t('center.loadFailed')} />
      ) : (
        <NextIntlClientProvider messages={{ notifications: messages }}>
          <NotificationList initial={rows} category={category} />
        </NextIntlClientProvider>
      )}
    </>
  );
}
