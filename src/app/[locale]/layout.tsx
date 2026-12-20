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

// Not preloaded: Apple devices never need these files, and the browser fetches them only
// when a character on the page is missing from the fonts before them.
const latin = localFont({
  src: '../../fonts/inter-latin.woff2',
  weight: '400 700',
  variable: '--font-latin',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
});

const arabic = localFont({
  src: '../../fonts/noto-sans-arabic.woff2',
  weight: '400 700',
  variable: '--font-arabic',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0600-06FF, U+200C-200F' }],
});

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
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: themeColors.light },
    { media: '(prefers-color-scheme: dark)', color: themeColors.dark },
  ],
};

export default async function LocaleLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  // Only what interactive components read. The rest stays on the server.
  const { language, money, auth, theme, web3 } = await getMessages();

  return (
    // The theme script may set data-theme before React loads.
    <html
      lang={locale}
      dir={directions[locale]}
      className={`${latin.variable} ${arabic.variable}`}
      suppressHydrationWarning
    >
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
