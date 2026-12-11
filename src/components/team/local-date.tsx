'use client';

import { useSyncExternalStore } from 'react';

import type { Locale } from '@/i18n/routing';

const noSubscription = () => () => {};

function formatDate(iso: string, locale: Locale, timeZone?: string) {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
    dateStyle: 'medium',
    ...(timeZone && { timeZone }),
  }).format(new Date(iso));
}

/** A day in the person's own time zone; the server renders it in UTC first. */
export function LocalDate({ iso, locale }: { iso: string; locale: Locale }) {
  const text = useSyncExternalStore(
    noSubscription,
    () => formatDate(iso, locale),
    () => formatDate(iso, locale, 'UTC'),
  );
  return <time dateTime={iso}>{text}</time>;
}
