import { ChevronRight, IdCard, Languages, ShieldCheck } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Avatar } from '@/components/account/avatar';
import { SignOutButton } from '@/components/auth/sign-out-button';
import { ThemeSwitch } from '@/components/brand/theme-switch';
import { LanguageSwitch } from '@/components/shell/language-switch';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { Link } from '@/i18n/navigation';
import type { KycStatus } from '@/lib/kyc';
import { readMyProfile } from '@/lib/my-profile';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

export const generateMetadata = screenMetadata('settings');

export default async function Page({ params }: PageProps<'/[locale]/account/settings'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale });
  const supabase = await supabaseServer();
  const [{ data }, profile, { data: methods }] = await Promise.all([
    supabase.rpc('get_my_kyc'),
    readMyProfile(),
    supabase.rpc('get_my_sign_in_methods'),
  ]);
  const status = data?.[0]?.status as KycStatus | undefined;
  // A Google account without a password is reminded to add one (task 1.9e).
  const noPassword = methods?.[0]?.has_password === false;

  return (
    <>
      <h1 className="text-xl font-semibold">{t('screens.settings.title')}</h1>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('profile.page.title')}</h2>
        <div className="rounded-xl bg-card px-4">
          <Link
            href="/account/settings/profile"
            className="flex min-h-14 pressable items-center gap-3 text-foreground -outline-offset-2 hover:bg-muted"
            data-testid="profile-link"
          >
            <Avatar
              username={profile?.username ?? null}
              url={profile?.avatarUrl ?? null}
              size="md"
            />
            <span className="min-w-0">{t('profile.page.link')}</span>
            {profile?.username && (
              <span dir="ltr" className="ms-auto truncate text-sm text-muted-foreground">
                {profile.username}
              </span>
            )}
            <ChevronRight
              aria-hidden="true"
              className={cn(
                'size-5 shrink-0 text-muted-foreground rtl:-scale-x-100',
                !profile?.username && 'ms-auto',
              )}
            />
          </Link>
        </div>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('auth.securityPage.title')}</h2>
        <div className="rounded-xl bg-card px-4">
          <Link
            href="/account/settings/security"
            // The status moves to its own line only when the row is too narrow for it.
            className="flex min-h-14 pressable flex-wrap items-center gap-3 py-2 text-foreground -outline-offset-2 hover:bg-muted"
            data-testid="security-link"
          >
            <ShieldCheck aria-hidden="true" strokeWidth={1.75} className="size-5 shrink-0" />
            <span className="min-w-0 grow basis-0 wrap-anywhere">
              {t('auth.securityPage.link')}
            </span>
            {noPassword && (
              <span
                className="ms-auto text-end text-sm text-destructive"
                data-testid="password-reminder"
              >
                {t('auth.password.notSetShort')}
              </span>
            )}
            <ChevronRight
              aria-hidden="true"
              className="ms-auto size-5 shrink-0 text-muted-foreground rtl:-scale-x-100"
            />
          </Link>
        </div>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('identity.title')}</h2>
        <div className="rounded-xl bg-card px-4">
          <Link
            href="/account/settings/identity"
            // The status moves to its own line only when the row is too narrow for it.
            className="flex min-h-14 pressable flex-wrap items-center gap-3 py-2 text-foreground -outline-offset-2 hover:bg-muted"
            data-testid="identity-link"
          >
            <IdCard aria-hidden="true" strokeWidth={1.75} className="size-5 shrink-0" />
            <span className="min-w-0 grow basis-0 wrap-anywhere">{t('identity.link')}</span>
            {status && (
              <span className="ms-auto text-end text-sm text-muted-foreground">
                {t(`identity.status.${status}`)}
              </span>
            )}
            <ChevronRight
              aria-hidden="true"
              className="ms-auto size-5 shrink-0 text-muted-foreground rtl:-scale-x-100"
            />
          </Link>
        </div>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('theme.label')}</h2>
        <div className="rounded-xl bg-card p-3">
          <ThemeSwitch className="flex w-full flex-wrap rounded-xl *:flex-1 *:justify-center" />
        </div>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('shell.language')}</h2>
        <div className="flex items-center gap-3 rounded-xl bg-card px-4">
          <Languages aria-hidden="true" strokeWidth={1.75} className="size-5 shrink-0" />
          <LanguageSwitch className="flex min-h-14 flex-1 pressable items-center text-foreground underline-offset-4 -outline-offset-2 hover:underline" />
        </div>
      </section>
      <div>
        <SignOutButton locale={locale} />
      </div>
    </>
  );
}
