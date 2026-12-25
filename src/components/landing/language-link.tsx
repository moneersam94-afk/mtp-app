'use client';

import { useLocale, useTranslations } from 'next-intl';

import { Link, usePathname } from '@/i18n/navigation';
import { directions } from '@/i18n/routing';
import { LOCALE_COOKIE, rememberPreference } from '@/lib/preferences';

/** The language switch of the top bar: two letters, so the bar fits a phone. */
export function LanguageLink({ className, label }: { className?: string; label: string }) {
  const t = useTranslations('language');
  const pathname = usePathname();
  const other = useLocale() === 'ar' ? 'en' : 'ar';

  return (
    <Link
      href={pathname}
      locale={other}
      hrefLang={other}
      aria-label={t('switch')}
      className={className}
      onClick={() => rememberPreference(LOCALE_COOKIE, other)}
    >
      <span lang={other} dir={directions[other]}>
        {label}
      </span>
    </Link>
  );
}
