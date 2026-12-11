import {
  CircleAlert,
  CircleCheck,
  KeyRound,
  Link2,
  Smartphone,
  type LucideIcon,
} from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import type { Locale } from '@/i18n/routing';
import { cn } from '@/lib/utils';

function Line({
  href,
  icon: Icon,
  label,
  value,
  good,
  testId,
}: {
  href: string;
  icon: LucideIcon;
  label: string;
  value: string;
  /** Null for a line that is neither a protection nor a gap. */
  good: boolean | null;
  testId: string;
}) {
  const Mark = good === null ? null : good ? CircleCheck : CircleAlert;
  return (
    <li>
      <a
        href={href}
        data-testid={testId}
        {...(good !== null && { 'data-good': good })}
        className="-mx-2 flex min-h-14 pressable items-center gap-3 rounded-lg px-2 py-2 text-foreground -outline-offset-2 hover:bg-muted"
      >
        <Icon aria-hidden="true" strokeWidth={1.75} className="size-5 shrink-0" />
        <span className="flex min-w-0 grow flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0">{label}</span>
          <span
            className={cn(
              'inline-flex min-w-0 items-center gap-1.5 text-sm',
              good === false ? 'font-semibold text-destructive' : 'text-muted-foreground',
            )}
          >
            {Mark && (
              <Mark aria-hidden="true" className={cn('size-4 shrink-0', good && 'text-profit')} />
            )}
            <bdi className="break-all">{value}</bdi>
          </span>
        </span>
      </a>
    </li>
  );
}

/**
 * What protects the account at a glance, at the top of "Sign-in and security" (redesign
 * step 10). Each line leads to its own section below; nothing here changes a setting.
 */
export async function SecuritySummary({
  locale,
  hasPassword,
  googleEmail,
  twoFactor,
}: {
  locale: Locale;
  hasPassword: boolean;
  googleEmail: string | null;
  /** Left out when it could not be read. */
  twoFactor: boolean | null;
}) {
  const t = await getTranslations({ locale, namespace: 'auth.securityPage.summary' });

  return (
    <section aria-labelledby="security-summary-title" className="flex flex-col gap-2">
      <h2 id="security-summary-title" className="px-1 text-sm font-semibold text-muted-foreground">
        {t('title')}
      </h2>
      <ul className="flex flex-col divide-y rounded-xl bg-card px-4">
        <Line
          href="#password"
          icon={KeyRound}
          label={t('password')}
          value={t(hasPassword ? 'passwordSet' : 'passwordNotSet')}
          good={hasPassword}
          testId="summary-password"
        />
        {twoFactor !== null && (
          <Line
            href="#two-factor"
            icon={Smartphone}
            label={t('twoFactor')}
            value={t(twoFactor ? 'on' : 'off')}
            good={twoFactor}
            testId="summary-two-factor"
          />
        )}
        <Line
          href="#google"
          icon={Link2}
          label={t('google')}
          value={googleEmail ?? t('notLinked')}
          // Google is a way in, not a protection: not linking it is not a warning.
          good={null}
          testId="summary-google"
        />
      </ul>
    </section>
  );
}
