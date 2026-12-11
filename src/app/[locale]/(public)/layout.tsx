import { LogoMark, Wordmark } from '@/components/brand/logo';
import { LanguageSwitch } from '@/components/shell/language-switch';
import { Link } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';

/**
 * Pages anyone may open without an account, such as a certificate's check (redesign step
 * 8b-2): the brand, the language, and the page.
 */
export default async function PublicLayout({ children, params }: LayoutProps<'/[locale]'>) {
  await readLocale(params);
  return (
    <div className="flex min-h-dvh flex-col bg-background safe-x text-foreground">
      <header className="flex items-center justify-between gap-3 px-4 pt-2 safe-top">
        <Link href="/sign-up" className="inline-flex min-h-touch items-center gap-2">
          <LogoMark className="size-8" />
          <Wordmark className="text-lg" />
        </Link>
        <LanguageSwitch className="inline-flex min-h-touch min-w-touch pressable items-center justify-center rounded-full px-3 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground" />
      </header>
      <main
        id="content"
        className="mx-auto flex w-full max-w-md flex-1 rise-stagger flex-col gap-6 px-4 pt-6 pb-10"
      >
        {children}
      </main>
    </div>
  );
}
