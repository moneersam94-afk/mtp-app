import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { LanguageSwitch } from '@/components/shell/language-switch';
import { SpaceBadge } from '@/components/ui/display';
import { SpaceContainer } from '@/components/ui/space-container';
import { Link } from '@/i18n/navigation';

import { AdminNav } from './admin-nav';

const controlClass =
  'pressable inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-md px-2 hover:bg-muted';

/**
 * The frame of the admin area. It handles real money, so it wears the real space's color,
 * and says "Admin" in words.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const t = useTranslations();

  return (
    <SpaceContainer space="real" className="flex min-h-dvh flex-col">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-20 focus:rounded-md focus:bg-card focus:p-3"
      >
        {t('shell.skip')}
      </a>

      <header className="sticky top-0 z-10 border-b glass safe-top safe-x print:hidden">
        <div aria-hidden="true" className="h-0.5 bg-tint" />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
          <SpaceBadge data-testid="admin-badge">{t('admin.badge')}</SpaceBadge>
          <div className="ms-auto flex flex-wrap items-center justify-end gap-1 lg:order-last">
            <LanguageSwitch className={controlClass} />
            <Link href="/real/wallet" className={controlClass}>
              {t('admin.backToApp')}
            </Link>
          </div>
          <div className="w-full min-w-0 lg:w-auto lg:flex-1">
            <AdminNav />
          </div>
        </div>
      </header>

      {/* The safe-area inset sits outside, so it adds to the page padding instead of replacing it. */}
      <div className="flex flex-1 flex-col safe-x">
        <main
          id="content"
          tabIndex={-1}
          className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-4 lg:p-8"
        >
          {children}
        </main>
      </div>
    </SpaceContainer>
  );
}
