import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { LanguageSwitch } from '@/components/shell/language-switch';
import { SpaceBadge } from '@/components/ui/display';
import { SpaceContainer } from '@/components/ui/space-container';
import { Link } from '@/i18n/navigation';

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

      <header className="sticky top-0 z-10 border-b bg-card safe-top safe-x print:hidden">
        <div aria-hidden="true" className="h-1 bg-tint" />
        <div className="flex flex-wrap items-center gap-x-3 px-4 py-1">
          <SpaceBadge data-testid="admin-badge">{t('admin.badge')}</SpaceBadge>
          <nav aria-label={t('admin.navigation')}>
            <Link href="/admin/trades" className={controlClass}>
              {t('admin.trades.title')}
            </Link>
            <Link href="/admin/withdrawals" className={controlClass}>
              {t('admin.withdrawals.title')}
            </Link>
            <Link href="/admin/kyc" className={controlClass}>
              {t('admin.kyc.title')}
            </Link>
            <Link href="/admin/subscribers" className={controlClass}>
              {t('admin.subscribers.title')}
            </Link>
            <Link href="/admin/levels" className={controlClass}>
              {t('admin.levels.title')}
            </Link>
            <Link href="/admin/support" className={controlClass}>
              {t('admin.support.title')}
            </Link>
            <Link href="/admin/challenges" className={controlClass}>
              {t('admin.challenges.title')}
            </Link>
            <Link href="/admin/competitions" className={controlClass}>
              {t('admin.competitions.title')}
            </Link>
            <Link href="/admin/boards" className={controlClass}>
              {t('admin.boards.title')}
            </Link>
            <Link href="/admin/academy" className={controlClass}>
              {t('admin.academy.title')}
            </Link>
            <Link href="/admin/demo" className={controlClass}>
              {t('admin.demo.title')}
            </Link>
            <Link href="/admin/house" className={controlClass}>
              {t('admin.house.title')}
            </Link>
            <Link href="/admin/deposits" className={controlClass}>
              {t('admin.deposits.title')}
            </Link>
            <Link href="/admin/platform" className={controlClass}>
              {t('admin.platform.title')}
            </Link>
            <Link href="/admin/audit" className={controlClass}>
              {t('admin.audit.title')}
            </Link>
            <Link href="/admin/casino" className={controlClass}>
              {t('admin.casino.title')}
            </Link>
          </nav>
          <div className="ms-auto flex flex-wrap items-center justify-end gap-1">
            <LanguageSwitch className={controlClass} />
            <Link href="/real/wallet" className={controlClass}>
              {t('admin.backToApp')}
            </Link>
          </div>
        </div>
      </header>

      <main
        id="content"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-4 safe-x lg:p-8"
      >
        {children}
      </main>
    </SpaceContainer>
  );
}
