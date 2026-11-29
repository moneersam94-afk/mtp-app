import { CircleUserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { Link } from '@/i18n/navigation';
import {
  ACCOUNT_PATH,
  accountScreens,
  tabs,
  type AccountScreen,
  type Space,
} from '@/lib/navigation';

import { LanguageSuggestion } from './language-suggestion';
import { LanguageSwitch } from './language-switch';
import { NavLinks } from './nav-links';
import { SpaceSwitcher } from './space-switcher';

type Props = { space: Space; area: 'space' | 'account'; children: ReactNode };

const controlClass =
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-2 hover:bg-muted active:bg-border';

/**
 * The frame around every screen. The space is always shown as a color and as words, so
 * demo money can never be mistaken for real money, even without color vision.
 */
export function Shell({ space, area, children }: Props) {
  const t = useTranslations();
  const spaceItems = tabs[space].map((screen) => ({ screen, label: t(`screens.${screen}.tab`) }));
  const accountItems = (Object.keys(accountScreens) as AccountScreen[]).map((screen) => ({
    screen,
    label: t(`screens.${screen}.tab`),
  }));

  return (
    <div data-space={space} className="flex min-h-dvh flex-col">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-20 focus:rounded-lg focus:bg-background focus:p-3"
      >
        {t('shell.skip')}
      </a>

      <header className="sticky top-0 z-10 border-b bg-background pt-[env(safe-area-inset-top)] safe-x">
        {/* The colored edge is decoration: the badge below says the same thing in words. */}
        <div aria-hidden="true" className="h-1 bg-space" />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
          <span
            data-testid="space-badge"
            className="rounded-md bg-space px-2 py-1 text-sm font-semibold text-space-foreground"
          >
            {t(`spaces.${space}Badge`)}
          </span>
          <div className="hidden lg:block">
            <SpaceSwitcher space={space} area={area} />
          </div>
          <div className="ms-auto flex flex-wrap items-center justify-end gap-1">
            <LanguageSwitch className={controlClass} />
            <Link
              href={ACCOUNT_PATH}
              className={controlClass}
              aria-current={area === 'account' ? 'true' : undefined}
            >
              <CircleUserRound aria-hidden="true" className="size-5" />
              <span className="sr-only sm:not-sr-only">{t('shell.account')}</span>
            </Link>
          </div>
        </div>
      </header>

      {/* On phones the switcher scrolls away with the content; the badge never does. */}
      <div className="safe-x lg:hidden">
        <div className="px-4 pt-3">
          <SpaceSwitcher space={space} area={area} />
        </div>
      </div>

      <div className="flex flex-1 flex-col safe-x lg:flex-row">
        <aside className="sticky top-20 hidden max-h-[calc(100dvh-5rem)] w-60 shrink-0 self-start overflow-y-auto p-3 lg:block">
          <nav aria-label={t('shell.spaceNavigation')}>
            <NavLinks variant="sidebar" items={spaceItems} />
          </nav>
          <nav aria-label={t('shell.accountNavigation')} className="mt-4 border-t pt-4">
            <NavLinks variant="sidebar" items={accountItems} />
          </nav>
        </aside>

        <main
          id="content"
          tabIndex={-1}
          className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 p-4 lg:p-8"
        >
          {children}
        </main>
      </div>

      <div className="sticky bottom-0 z-10 bg-background safe-x">
        <LanguageSuggestion />
        <nav
          aria-label={t('shell.spaceNavigation')}
          className="border-t pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          <NavLinks variant="tabs" items={spaceItems} />
        </nav>
      </div>
    </div>
  );
}
