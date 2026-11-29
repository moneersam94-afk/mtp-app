'use client';

import { useLocale, useTranslations } from 'next-intl';

import { Link, usePathname } from '@/i18n/navigation';
import { directions } from '@/i18n/routing';
import { LOCALE_COOKIE, rememberPreference } from '@/lib/preferences';

export function LanguageSwitch({ className }: { className?: string }) {
  const t = useTranslations('language');
  const pathname = usePathname();
  const other = useLocale() === 'ar' ? 'en' : 'ar';

  return (
    <Link
      href={pathname}
      locale={other}
      hrefLang={other}
      // Starts with the visible text, so voice control can target what is on screen.
      aria-label={t('switch')}
      className={className}
      onClick={() => rememberPreference(LOCALE_COOKIE, other)}
    >
      <span lang={other} dir={directions[other]}>
        {t('other')}
      </span>
    </Link>
  );
}
