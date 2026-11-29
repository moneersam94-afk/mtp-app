import { defineRouting } from 'next-intl/routing';

export const routing = defineRouting({
  locales: ['ar', 'en'],
  defaultLocale: 'ar',
  // Arabic has no prefix (/demo); English does (/en/demo).
  localePrefix: 'as-needed',
  // A shared link always opens in its own language. English is suggested, never forced.
  localeDetection: false,
  // The choice is stored by us, and only when someone makes it: see src/lib/preferences.ts.
  localeCookie: false,
});

export type Locale = (typeof routing.locales)[number];

export const directions: Record<Locale, 'rtl' | 'ltr'> = { ar: 'rtl', en: 'ltr' };
