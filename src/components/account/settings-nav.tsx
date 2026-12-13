import {
  Bell,
  IdCard,
  Languages,
  Palette,
  ShieldCheck,
  UserRound,
  UserX,
  type LucideIcon,
} from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { SignOutButton } from '@/components/auth/sign-out-button';
import { ThemeSwitch } from '@/components/brand/theme-switch';
import { LanguageSwitch } from '@/components/shell/language-switch';
import type { Locale } from '@/i18n/routing';
import type { AccountSummary } from '@/lib/account-summary';
import { cn } from '@/lib/utils';

import { SettingsLink } from './settings-link';

/** The small square in front of each row. */
export function RowIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
    >
      <Icon strokeWidth={1.75} className="size-5" />
    </span>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="px-1 text-sm font-semibold text-muted-foreground">
        {title}
      </h2>
      <div className="flex flex-col divide-y rounded-xl bg-card px-4">{children}</div>
    </section>
  );
}

/**
 * Every section of the account in one list (redesign step 10): the phone's account screen,
 * and the side pane that stays on screen beside the open section on large screens. Choices
 * that take one tap (appearance, language) are made right here.
 */
export async function SettingsNav({
  locale,
  summary,
  wide = false,
}: {
  locale: Locale;
  summary: AccountSummary;
  /** On the account screen itself: the groups two by two on large screens. */
  wide?: boolean;
}) {
  const t = await getTranslations({ locale });
  const { profile, kyc, methods, twoFactor } = summary;
  // A Google account without a password is reminded to add one (task 1.9e).
  const noPassword = methods?.hasPassword === false;

  return (
    <nav
      aria-label={t('accountHub.nav')}
      className={cn('flex flex-col gap-6', wide && 'lg:grid lg:grid-cols-2 lg:items-start')}
    >
      <Section id="settings-account" title={t('accountHub.groups.account')}>
        <SettingsLink
          href="/account/settings/profile"
          icon={<RowIcon icon={UserRound} />}
          label={t('profile.page.title')}
          {...(profile?.username && {
            value: (
              <bdi dir="ltr" className="block truncate">
                @{profile.username}
              </bdi>
            ),
          })}
          testId="profile-link"
        />
        <SettingsLink
          href="/account/settings/identity"
          icon={<RowIcon icon={IdCard} />}
          label={t('identity.title')}
          {...(kyc && { value: t(`identity.status.${kyc}`) })}
          {...((kyc === 'rejected' || kyc === 'revoked') && { valueTone: 'attention' as const })}
          testId="identity-link"
        />
        <SettingsLink
          href="/account/settings/security"
          icon={<RowIcon icon={ShieldCheck} />}
          label={t('auth.securityPage.title')}
          {...(noPassword
            ? {
                value: (
                  <span data-testid="password-reminder">{t('auth.password.notSetShort')}</span>
                ),
                valueTone: 'attention' as const,
              }
            : twoFactor !== null && {
                value: t(twoFactor ? 'accountHub.twoFactorOn' : 'accountHub.twoFactorOff'),
              })}
          testId="security-link"
        />
      </Section>

      <Section id="settings-preferences" title={t('accountHub.groups.preferences')}>
        <div className="flex flex-col gap-3 py-3">
          <span className="flex min-w-0 items-center gap-3 wrap-anywhere">
            <RowIcon icon={Palette} />
            {t('theme.label')}
          </span>
          <ThemeSwitch className="flex w-full min-w-0 flex-wrap *:min-w-0 *:flex-1 *:justify-center *:wrap-anywhere" />
        </div>
        <div className="flex min-h-14 flex-wrap items-center gap-x-3 py-2">
          <RowIcon icon={Languages} />
          <span className="grow">{t('shell.language')}</span>
          <LanguageSwitch className="inline-flex min-h-touch pressable items-center rounded-full px-3 font-semibold text-primary -outline-offset-2 hover:bg-muted" />
        </div>
        <SettingsLink
          href="/account/settings/notifications"
          icon={<RowIcon icon={Bell} />}
          label={t('notifications.preferences.title')}
          testId="notifications-link"
        />
      </Section>

      <div className={cn('flex flex-col gap-4', wide && 'lg:col-span-2')}>
        <div className="flex flex-col rounded-xl bg-card px-4">
          <SettingsLink
            href="/account/settings/close-account"
            icon={<RowIcon icon={UserX} />}
            label={t('accountHub.closeAccount.title')}
            testId="close-account-link"
          />
        </div>
        <div>
          <SignOutButton locale={locale} />
        </div>
      </div>
    </nav>
  );
}
