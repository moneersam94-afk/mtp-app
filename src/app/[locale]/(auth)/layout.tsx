import { getTranslations } from 'next-intl/server';

import { LogoMark, LogoTile, Wordmark } from '@/components/brand/logo';
import { LanguageSwitch } from '@/components/shell/language-switch';
import { readLocale } from '@/lib/read-locale';

/**
 * Pages before signing in (redesign step 3): the brand, then just the task at hand. On a
 * large screen the brand gets its own panel at the start side.
 */
export default async function AuthLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale });

  return (
    <div className="min-h-dvh bg-background text-foreground lg:grid lg:grid-cols-2">
      <aside className="hero-card sticky top-0 hidden h-dvh flex-col justify-between p-12 lg:flex">
        <span className="relative inline-flex items-center gap-3 text-on-hero">
          <LogoMark className="size-10" />
          <Wordmark className="text-xl" onHero />
        </span>
        <p className="relative max-w-md text-2xl font-semibold text-on-hero">{t('auth.tagline')}</p>
        <p className="relative text-sm text-on-hero-secondary">{t('app.name')}</p>
      </aside>

      <div className="flex min-h-dvh flex-col safe-x">
        <div className="flex justify-end px-2 pt-2 safe-top">
          <LanguageSwitch className="inline-flex min-h-touch min-w-touch pressable items-center justify-center rounded-full px-3 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground" />
        </div>
        {/* From the top, not centered: a line that appears late (the security check, its retry
            button) would otherwise move everything above it. */}
        <main
          id="content"
          className="mx-auto flex w-full max-w-md flex-1 rise-stagger flex-col gap-6 px-4 pt-2 pb-10 lg:pt-16"
        >
          {/* The brand on phones; the panel above shows it on large screens. */}
          <div className="flex flex-col items-center gap-3 text-center lg:hidden">
            <LogoTile />
            <Wordmark className="text-xl" />
            <p className="text-muted-foreground">{t('auth.tagline')}</p>
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
