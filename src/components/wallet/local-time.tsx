'use client';

import { useSyncExternalStore } from 'react';

import type { Locale } from '@/i18n/routing';

const noSubscription = () => () => {};

/** A moment as the person reads it, in their time zone unless another is given. */
export function formatLocalTime(iso: string, locale: Locale, timeZone?: string) {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...(timeZone && { timeZone }),
  }).format(new Date(iso));
}

/**
 * A moment in the person's own time zone (CLAUDE.md: stored in UTC, shown locally). The
 * server does not know the time zone, so it renders UTC and the browser replaces it.
 */
export function LocalTime({ iso, locale }: { iso: string; locale: Locale }) {
  const text = useSyncExternalStore(
    noSubscription,
    () => formatLocalTime(iso, locale),
    () => `${formatLocalTime(iso, locale, 'UTC')} UTC`,
  );
  return <time dateTime={iso}>{text}</time>;
}
