import { getTranslations } from 'next-intl/server';

import { LogoMark, Wordmark } from '@/components/brand/logo';
import { ThemeSwitch } from '@/components/brand/theme-switch';
import { LanguageLink } from '@/components/landing/language-link';
import { LanguageSwitch } from '@/components/shell/language-switch';
import { buttonStyles } from '@/components/ui/button-styles';
import { Link } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';
import { cn } from '@/lib/utils';

const quiet =
  'inline-flex min-h-touch pressable items-center justify-center rounded-full px-2 text-sm whitespace-nowrap sm:px-3 font-semibold text-muted-foreground hover:bg-muted hover:text-foreground';

/**
 * The landing page (task 1.13) for visitors without an account. Static: it reads no cookie,
 * so a cache can serve it to everyone (see src/proxy.ts).
 */
export default async function MarketingLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'landing' });

  return (
    <div className="flex min-h-dvh flex-col bg-background safe-x text-foreground">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-2 glass-edge glass px-4 safe-top">
        <Link href="/" className="inline-flex min-h-touch items-center gap-2">
          <LogoMark className="size-8" />
          <Wordmark className="hidden text-lg sm:inline" />
        </Link>
        <nav aria-label={t('nav')} className="hidden md:block">
          <Link href="/#how" className={quiet}>
            {t('howItWorks')}
          </Link>
        </nav>
        <div className="flex items-center gap-1">
          <div className="hidden lg:block">
            <ThemeSwitch />
          </div>
          <LanguageLink className={quiet} label={t('languageShort')} />
          <Link href="/sign-in" className={quiet}>
            {t('signIn')}
          </Link>
          <Link
            href="/sign-up"
            className={cn(buttonStyles({ variant: 'secondary' }), 'px-4 whitespace-nowrap')}
          >
            {t('signUp')}
          </Link>
        </div>
      </header>
      <main id="content" className="flex flex-1 flex-col">
        {children}
      </main>
      <footer className="bg-background px-4 py-12 text-foreground">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
          <nav aria-label={t('footer.pages')}>
            <ul className="flex flex-wrap gap-x-1">
              <li>
                <Link href="/about" className={quiet}>
                  {t('trust.links.about')}
                </Link>
              </li>
              <li>
                <Link href="/#how" className={quiet}>
                  {t('howItWorks')}
                </Link>
              </li>
              {(['risks', 'terms', 'privacy'] as const).map((page) => (
                <li key={page}>
                  <Link href={`/${page}`} className={quiet}>
                    {t(`trust.links.${page}`)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <p className="text-sm text-pretty text-muted-foreground">{t('footer.risk')}</p>
          <ul className="flex flex-col gap-1 text-sm">
            <li>
              {t('footer.contact')}:{' '}
              <a href="mailto:support@king4trade.com" className="underline underline-offset-4">
                support@king4trade.com
              </a>
            </li>
            <li>
              {t('footer.abuse')}:{' '}
              <a href="mailto:abuse@king4trade.com" className="underline underline-offset-4">
                abuse@king4trade.com
              </a>
            </li>
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <LanguageSwitch className={quiet} />
            <ThemeSwitch />
          </div>
          <p className="text-sm text-muted-foreground">
            {t('footer.rights', { year: new Date().getFullYear() })}
          </p>
        </div>
      </footer>
    </div>
  );
}
