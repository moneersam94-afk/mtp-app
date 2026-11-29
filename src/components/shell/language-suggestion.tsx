'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, useSyncExternalStore } from 'react';

import { Link, usePathname } from '@/i18n/navigation';
import { hasChosenLocale, LOCALE_COOKIE, rememberPreference } from '@/lib/preferences';

const subscribe = () => () => {};

function prefersEnglish(): boolean {
  return !hasChosenLocale() && navigator.language.toLowerCase().startsWith('en');
}

/**
 * Offers English, once, to someone reading Arabic with an English browser. It never
 * redirects and never disappears on its own.
 */
export function LanguageSuggestion() {
  const t = useTranslations('language');
  const locale = useLocale();
  const pathname = usePathname();
  const [answered, setAnswered] = useState(false);
  const suggested = useSyncExternalStore(subscribe, prefersEnglish, () => false);

  if (locale !== 'ar' || answered || !suggested) return null;

  const answer = (choice: 'ar' | 'en') => {
    rememberPreference(LOCALE_COOKIE, choice);
    setAnswered(true);
  };

  return (
    <section
      aria-label={t('suggestionLabel')}
      lang="en"
      dir="ltr"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-4 py-2"
    >
      <p className="me-auto">{t('suggestionText')}</p>
      <Link
        href={pathname}
        locale="en"
        className="inline-flex min-h-11 items-center rounded-lg px-2 font-semibold underline underline-offset-4 hover:bg-muted active:bg-border"
        onClick={() => answer('en')}
      >
        {t('suggestionAccept')}
      </Link>
      <button
        type="button"
        className="inline-flex min-h-11 items-center rounded-lg px-2 text-foreground/80 hover:bg-muted active:bg-border"
        onClick={() => answer('ar')}
      >
        {t('suggestionDismiss')}
      </button>
    </section>
  );
}
