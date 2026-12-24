import type { Metadata, Viewport } from 'next';
import { hasLocale, NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations, setRequestLocale } from 'next-intl/server';
import localFont from 'next/font/local';
import { notFound } from 'next/navigation';

import { ThemeScript } from '@/components/brand/theme-script';
import { DeviceFingerprint } from '@/components/shell/device-fingerprint';
import { DirectionProvider } from '@/components/ui/overlay';
import { themeColors } from '@/design/theme-colors';
import { directions, routing } from '@/i18n/routing';

import '../globals.css';

// Direction A: IBM Plex Sans Arabic for text, Readex Pro for headings and amounts. Each
// script is its own family, so a page downloads only the scripts it shows. Font loader
// options must be literals, so the Arabic range is written out in both places.

const bodyLatin = localFont({
  src: [
    { path: '../../fonts/plex-latin-400.woff2', weight: '400' },
    { path: '../../fonts/plex-latin-600.woff2', weight: '600' },
  ],
  variable: '--font-body-latin',
  display: 'swap',
  // No Arial stand-in: it has no unicode-range, so it would draw the Arabic too.
  adjustFontFallback: false,
});

const bodyArabic = localFont({
  src: [
    { path: '../../fonts/plex-arabic-400.woff2', weight: '400' },
    { path: '../../fonts/plex-arabic-600.woff2', weight: '600' },
  ],
  variable: '--font-body-arabic',
  display: 'swap',
  declarations: [
    { prop: 'unicode-range', value: 'U+0600-06FF, U+200C-200F, U+FB50-FDFF, U+FE70-FEFC' },
  ],
});

const displayLatin = localFont({
  src: '../../fonts/readex-latin.woff2',
  weight: '160 700',
  variable: '--font-display-latin',
  display: 'swap',
  // No Arial stand-in: it has no unicode-range, so it would draw the Arabic too.
  adjustFontFallback: false,
  preload: false,
});

const displayArabic = localFont({
  src: '../../fonts/readex-arabic.woff2',
  weight: '160 700',
  variable: '--font-display-arabic',
  display: 'swap',
  preload: false,
  declarations: [
    { prop: 'unicode-range', value: 'U+0600-06FF, U+200C-200F, U+FB50-FDFF, U+FE70-FEFC' },
  ],
});

const fontVariables = [bodyLatin, bodyArabic, displayLatin, displayArabic]
  .map((font) => font.variable)
  .join(' ');

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: LayoutProps<'/[locale]'>): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: 'app' });
  return {
    title: { default: t('name'), template: `%s | ${t('name')}` },
    description: t('description'),
    robots: { index: false, follow: false },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // The app is dark unless the user picks light, so the browser bars follow the default.
  themeColor: themeColors.dark,
};

export default async function LocaleLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  // Only what interactive components read. The rest stays on the server.
  const { language, money, auth, theme, web3 } = await getMessages();

  return (
    // The theme script may set data-theme before React loads.
    <html lang={locale} dir={directions[locale]} className={fontVariables} suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>
        <NextIntlClientProvider messages={{ language, money, auth, theme, web3 }}>
          <DirectionProvider dir={directions[locale]}>{children}</DirectionProvider>
          <DeviceFingerprint />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
