'use client';

import { useLocale, useTranslations } from 'next-intl';

import { LocalTime } from '@/components/wallet/local-time';
import type { Locale } from '@/i18n/routing';
import { isNotificationEvent, notificationParts } from '@/lib/notifications';

/**
 * A notification's title and text in the reader's language. The words come from the
 * messages files; the stored payload only fills in numbers, codes and reasons.
 */
export function useNotificationText(event: string, payload: unknown) {
  const t = useTranslations('notifications.events');
  const locale = useLocale() as Locale;
  const key = isNotificationEvent(event) ? event : 'unknown';
  const { values, when, href } = notificationParts(event, payload);
  const tags = {
    n: (chunks: React.ReactNode) => <bdi dir="ltr">{chunks}</bdi>,
    when: () => (when ? <LocalTime iso={when} locale={locale} /> : '—'),
  };
  return {
    title: t.rich(`${key}.title`, { ...values, ...tags }),
    body: t.rich(`${key}.body`, { ...values, ...tags }),
    href,
  };
}
