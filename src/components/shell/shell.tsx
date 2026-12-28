import { Trophy } from 'lucide-react';
import { NextIntlClientProvider, useMessages, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { Logo } from '@/components/brand/logo';
import { LanguageSync } from '@/components/notifications/language-sync';
import { NotificationBell } from '@/components/notifications/notification-bell';
import { SpaceBadge } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import type { KycStatus } from '@/lib/kyc';
import type { NotificationBadge } from '@/lib/my-notifications';
import { screens, spaceHome, tabNames, type Space, type Tab } from '@/lib/navigation';

import { AccountMenu } from './account-menu';
import { LanguageSuggestion } from './language-suggestion';
import { MaintenanceBanner } from './maintenance-banner';
import { ShellFrame } from './shell-frame';
import { SpaceSwitcher } from './space-switcher';
import { TabBar } from './tab-bar';
import { TrophyLink } from './trophy-link';

type Props = {
  space: Space;
  /** The account's name and picture for the avatar; the plain icon when not known. */
  profile?: { username: string | null; avatarUrl: string | null } | null;
  /** The bell and its unread count; left out when they cannot be read. */
  notifications?: NotificationBadge | null;
  children: ReactNode;
};

const KYC_STATUSES: KycStatus[] = ['unverified', 'in_review', 'approved', 'rejected', 'revoked'];
const LEVELS = ['bronze', 'silver', 'gold', 'platinum', 'diamond'] as const;

const controlClass =
  'pressable inline-flex min-h-touch min-w-touch items-center justify-center rounded-full hover:bg-muted';

/**
 * The frame around every screen: the account, Real / Demo and the alerts on top, the five
 * tabs at the bottom (a sidebar on large screens). Demo is always said in words as well as
 * shown in its color, so demo money can never be mistaken for real money.
 */
export function Shell({ space, profile, notifications, children }: Props) {
  const t = useTranslations();
  const { notifications: notificationMessages } = useMessages();
  const tabLabels = Object.fromEntries(tabNames.map((tab) => [tab, t(`tabs.${tab}`)])) as Record<
    Tab,
    string
  >;

  return (
    <ShellFrame space={space}>
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-30 focus:rounded-md focus:bg-card focus:p-3"
      >
        {t('shell.skip')}
      </a>

      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-6 border-e bg-card px-3 py-5 safe-top lg:flex print:hidden">
        <Link
          href={spaceHome[space]}
          className="flex min-h-touch pressable items-center rounded-lg px-3"
        >
          <Logo markClassName="size-8" className="text-lg" />
        </Link>
        <nav aria-label={t('shell.tabs')}>
          <TabBar space={space} variant="sidebar" labels={tabLabels} />
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clipped sideways: at the largest text the bell's count may reach past the edge. */}
        <header className="sticky top-0 z-20 overflow-x-clip border-b glass safe-top safe-x print:hidden">
          {/* Wraps only at the largest text sizes on the narrowest phones. */}
          <div className="flex flex-wrap items-center justify-between gap-x-0.5 px-1 py-1.5 sm:px-2 lg:px-6">
            <div className="flex flex-1 items-center">
              <AccountMenu
                profile={profile ?? null}
                labels={{
                  open: t('shell.menu.open'),
                  verification: t('shell.menu.verification'),
                  kyc: Object.fromEntries(
                    KYC_STATUSES.map((status) => [status, t(`identity.status.${status}`)]),
                  ) as Record<KycStatus, string>,
                  level: t('accountHub.level'),
                  levelNames: Object.fromEntries(
                    LEVELS.map((level) => [level, t(`trades.limits.levels.${level}`)]),
                  ),
                  levels: t('screens.levels.title'),
                  settings: t('shell.menu.settings'),
                  support: t('screens.support.title'),
                  admin: t('shell.menu.admin'),
                  signOut: t('auth.signOut'),
                }}
              />
            </div>
            <SpaceSwitcher
              space={space}
              label={t('spaces.switcher')}
              names={{ real: t('spaces.realBadge'), demo: t('spaces.demoBadge') }}
            />
            <div className="flex flex-1 items-center justify-end gap-0.5">
              <TrophyLink
                href={screens.challenges}
                label={t('shell.challenges')}
                className={controlClass}
              >
                <Trophy aria-hidden="true" className="size-5 text-gold" />
              </TrophyLink>
              {notifications && (
                <NextIntlClientProvider
                  messages={{ notifications: { bell: notificationMessages.bell } }}
                >
                  <LanguageSync userId={notifications.userId} />
                  <NotificationBell
                    userId={notifications.userId}
                    initialUnread={notifications.unread}
                    className={controlClass}
                  />
                </NextIntlClientProvider>
              )}
            </div>
          </div>
          {space === 'demo' && (
            // Stays on screen with the bar: every demo screen says so in words.
            <div className="flex justify-center px-4 pb-2">
              <SpaceBadge data-testid="space-badge" className="rounded-full px-3 py-0.5 text-xs">
                {t('shell.demoBanner')}
              </SpaceBadge>
            </div>
          )}
        </header>

        {/* The notch inset sits on a wrapper: on the same element it would replace the p-4. */}
        <div className="flex flex-1 flex-col safe-x">
          <main
            id="content"
            tabIndex={-1}
            className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 p-4 lg:p-8 lg:has-data-wide:max-w-5xl"
          >
            <MaintenanceBanner />
            {children}
          </main>
        </div>

        <div className="sticky bottom-0 z-20 safe-x print:hidden">
          <LanguageSuggestion />
          {/* Floats above the content as a glass island (direction A). */}
          <nav
            aria-label={t('shell.tabs')}
            className="mx-3 float-bottom rounded-2xl glass-edge glass p-1 shadow-floating lg:hidden"
          >
            <TabBar space={space} variant="bar" labels={tabLabels} />
          </nav>
        </div>
      </div>
    </ShellFrame>
  );
}
