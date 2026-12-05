import { ChevronRight, IdCard } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Avatar } from '@/components/account/avatar';
import { SignOutButton } from '@/components/auth/sign-out-button';
import { TwoFactorSettings } from '@/components/auth/two-factor-settings';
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
  const [{ data }, profile] = await Promise.all([supabase.rpc('get_my_kyc'), readMyProfile()]);
  const status = data?.[0]?.status as KycStatus | undefined;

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
      <TwoFactorSettings />
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('identity.title')}</h2>
        <div className="rounded-xl bg-card px-4">
          <Link
            href="/account/settings/identity"
            className="flex min-h-14 pressable items-center gap-3 text-foreground -outline-offset-2 hover:bg-muted"
            data-testid="identity-link"
          >
            <IdCard aria-hidden="true" strokeWidth={1.75} className="size-5 shrink-0" />
            <span className="min-w-0">{t('identity.link')}</span>
            {status && (
              <span className="ms-auto text-sm text-muted-foreground">
                {t(`identity.status.${status}`)}
              </span>
            )}
            <ChevronRight
              aria-hidden="true"
              className={cn(
                'size-5 shrink-0 text-muted-foreground rtl:-scale-x-100',
                !status && 'ms-auto',
              )}
            />
          </Link>
        </div>
      </section>
      <div>
        <SignOutButton locale={locale} />
      </div>
    </>
  );
}
