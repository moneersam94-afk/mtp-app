import { CircleUserRound } from 'lucide-react';
import { NextIntlClientProvider, useMessages, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { Avatar } from '@/components/account/avatar';
import { LanguageSync } from '@/components/notifications/language-sync';
import { NotificationBell } from '@/components/notifications/notification-bell';
import { SpaceBadge } from '@/components/ui/display';
import { SpaceContainer } from '@/components/ui/space-container';
import { Link } from '@/i18n/navigation';
import {
  ACCOUNT_PATH,
  accountScreens,
  tabs,
  type AccountScreen,
  type Space,
} from '@/lib/navigation';
import type { NotificationBadge } from '@/lib/my-notifications';

import { LanguageSuggestion } from './language-suggestion';
import { LanguageSwitch } from './language-switch';
import { NavLinks } from './nav-links';
import { SpaceSwitcher } from './space-switcher';

type Props = {
  space: Space;
  area: 'space' | 'account';
  /** The account's name and picture for the header; the plain icon when not known. */
  profile?: { username: string | null; avatarUrl: string | null } | null;
  /** The bell and its unread count; left out when they cannot be read. */
  notifications?: NotificationBadge | null;
  children: ReactNode;
};

const controlClass =
  'pressable inline-flex min-h-touch min-w-touch items-center justify-center gap-2 rounded-md px-2 hover:bg-muted';

/**
 * The frame around every screen. The space is always shown as a color and as words, so
 * demo money can never be mistaken for real money, even without color vision.
 */
export function Shell({ space, area, profile, notifications, children }: Props) {
  const t = useTranslations();
  const { notifications: notificationMessages } = useMessages();
  const spaceItems = tabs[space].map((screen) => ({ screen, label: t(`screens.${screen}.tab`) }));
  const accountItems = (Object.keys(accountScreens) as AccountScreen[]).map((screen) => ({
    screen,
    label: t(`screens.${screen}.tab`),
  }));

  return (
    <SpaceContainer space={space} className="flex min-h-dvh flex-col">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-20 focus:rounded-md focus:bg-card focus:p-3"
      >
        {t('shell.skip')}
      </a>

      <header className="sticky top-0 z-10 border-b bg-card safe-top safe-x print:hidden">
        {/* The colored edge is decoration: the badge below says the same thing in words. */}
        <div aria-hidden="true" className="h-1 bg-primary" />
        <div className="flex flex-wrap items-center gap-x-3 px-4 py-1">
          <SpaceBadge data-testid="space-badge">{t(`spaces.${space}Badge`)}</SpaceBadge>
          <div className="hidden lg:block">
            <SpaceSwitcher space={space} area={area} />
          </div>
          <div className="ms-auto flex flex-wrap items-center justify-end gap-1">
            <LanguageSwitch className={controlClass} />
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
            <Link
              href={ACCOUNT_PATH}
              className={controlClass}
              aria-current={area === 'account' ? 'true' : undefined}
            >
              {profile ? (
                <Avatar username={profile.username} url={profile.avatarUrl} size="sm" />
              ) : (
                <CircleUserRound aria-hidden="true" className="size-5" />
              )}
              <span className="sr-only sm:not-sr-only">{t('shell.account')}</span>
            </Link>
          </div>
        </div>
      </header>

      {/* On phones the switcher scrolls away with the content; the badge never does. */}
      <div className="safe-x lg:hidden print:hidden">
        <div className="px-4 pt-3">
          <SpaceSwitcher space={space} area={area} />
        </div>
      </div>

      <div className="flex flex-1 flex-col safe-x lg:flex-row">
        <aside className="sticky top-20 hidden sidebar-height w-60 shrink-0 self-start overflow-y-auto p-3 lg:block print:hidden">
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

      <div className="sticky bottom-0 z-10 bg-card safe-x print:hidden">
        <LanguageSuggestion />
        <nav aria-label={t('shell.spaceNavigation')} className="border-t safe-bottom lg:hidden">
          <NavLinks variant="tabs" items={spaceItems} />
        </nav>
      </div>
    </SpaceContainer>
  );
}
