import { getTranslations } from 'next-intl/server';

import { LogoMark, Wordmark } from '@/components/brand/logo';
import { LanguageSwitch } from '@/components/shell/language-switch';
import { buttonStyles } from '@/components/ui/button-styles';
import { Link } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';

const quiet =
  'inline-flex min-h-touch pressable items-center justify-center rounded-full px-3 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground';

/**
 * The landing page (task 1.13) for visitors without an account. Static: it reads no cookie,
 * so a cache can serve it to everyone (see src/proxy.ts). Its look follows the visual
 * refresh once that is merged.
 */
export default async function MarketingLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'landing' });

  return (
    <div className="flex min-h-dvh flex-col bg-background safe-x text-foreground">
      <header className="flex items-center justify-between gap-3 px-4 pt-2 safe-top">
        <Link href="/" className="inline-flex min-h-touch items-center gap-2">
          <LogoMark className="size-8" />
          <Wordmark className="text-lg" />
        </Link>
        <nav aria-label={t('nav')} className="hidden md:block">
          <a href="#how" className={quiet}>
            {t('howItWorks')}
          </a>
        </nav>
        <div className="flex items-center gap-1">
          <LanguageSwitch className={quiet} />
          <Link href="/sign-in" className={quiet}>
            {t('signIn')}
          </Link>
          <Link href="/sign-up" className={buttonStyles({ variant: 'secondary' })}>
            {t('signUp')}
          </Link>
        </div>
      </header>
      <main id="content" className="flex flex-1 flex-col">
        {children}
      </main>
    </div>
  );
}
