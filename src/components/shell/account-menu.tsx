'use client';

import {
  BadgeCheck,
  ChevronRight,
  CircleUserRound,
  Crown,
  Gauge,
  LifeBuoy,
  LogOut,
  Settings,
  ShieldHalf,
  type LucideIcon,
} from 'lucide-react';
import { useLocale } from 'next-intl';
import { DropdownMenu } from 'radix-ui';
import { useState, type ReactNode } from 'react';

import { Avatar } from '@/components/account/avatar';
import { useSpaceContainer } from '@/components/ui/space-container';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { SIGN_IN_PATH, withLocale } from '@/lib/auth/paths';
import type { KycStatus } from '@/lib/kyc';
import { ADMIN_PATH, screens } from '@/lib/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { disconnectLocalPush } from '@/lib/push-subscription';
import { cn } from '@/lib/utils';

/** The admin areas; holding any one of them opens the admin panel. */
const ADMIN_PERMISSIONS = [
  'trades.manage',
  'withdrawals.manage',
  'kyc.review',
  'subscribers.read',
  'challenges.manage',
  'academy.manage',
] as const;

type Details = { kyc: KycStatus | null; level: string | null; admin: boolean };

// Asked once per page load and shared by every layout after.
let details: Promise<Details> | null = null;

async function readDetails(): Promise<Details> {
  const supabase = supabaseBrowser();
  const [kyc, limits, ...admin] = await Promise.all([
    supabase.rpc('get_my_kyc'),
    supabase.rpc('get_my_trading_limits'),
    // The database answers; without the second factor it always says no, as the admin
    // pages do.
    ...ADMIN_PERMISSIONS.map((permission) =>
      supabase.rpc('i_have_permission', { p_permission: permission }),
    ),
  ]);
  return {
    kyc: (kyc.data?.[0]?.status as KycStatus | undefined) ?? null,
    level: limits.data?.[0]?.level ?? null,
    admin: admin.some(({ data }) => data === true),
  };
}

export type AccountMenuLabels = {
  open: string;
  verification: string;
  kyc: Record<KycStatus, string>;
  /** "Level", and each level's name. */
  level: string;
  levelNames: Record<string, string>;
  levels: string;
  settings: string;
  support: string;
  admin: string;
  signOut: string;
};

const itemClass =
  'flex min-h-11 cursor-default items-center gap-3 rounded-lg px-3 text-foreground outline-none data-highlighted:bg-muted data-highlighted:outline-2 data-highlighted:-outline-offset-2 data-highlighted:outline-foreground';

function MenuLink({
  href,
  icon: Icon,
  children,
}: {
  href: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Item asChild className={itemClass}>
      {/* Typed routes cannot see a path passed in; each one is a screen of the app. */}
      <Link href={href as '/account/levels'}>
        <Icon
          aria-hidden="true"
          strokeWidth={1.75}
          className="size-5 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0">{children}</span>
      </Link>
    </DropdownMenu.Item>
  );
}

/**
 * The account behind the avatar, at the start of the top bar: who is signed in, whether the
 * identity is verified and the level, leading to the account screen; then levels, settings,
 * support, the admin panel for admins, and signing out.
 */
export function AccountMenu({
  profile,
  labels,
}: {
  profile: { username: string | null; avatarUrl: string | null } | null;
  labels: AccountMenuLabels;
}) {
  const container = useSpaceContainer();
  const locale = useLocale() as Locale;
  const [state, setState] = useState<Details | null>(null);

  // Asked when the menu first opens, not on every page: most visits never open it.
  function load() {
    details ??= readDetails().catch(() => ({ kyc: null, level: null, admin: false }));
    void details.then(setState);
  }

  async function signOut() {
    // Ends this session only; other devices stay signed in.
    await disconnectLocalPush();
    await supabaseBrowser().auth.signOut({ scope: 'local' });
    window.location.assign(withLocale(locale, SIGN_IN_PATH));
  }

  const verified = state?.kyc === 'approved';
  const level = state?.level ? labels.levelNames[state.level] : undefined;

  return (
    <DropdownMenu.Root onOpenChange={(open) => open && load()}>
      <DropdownMenu.Trigger
        // Starts asking as the finger or pointer arrives, so the answer is usually there.
        onPointerEnter={load}
        aria-label={labels.open}
        data-testid="account-menu"
        // In pixels like every control of the top bar, so it keeps its size at large text.
        className="relative inline-flex size-touch shrink-0 pressable items-center justify-center rounded-full hover:bg-muted"
      >
        {profile ? (
          <>
            <Avatar
              username={profile.username}
              url={profile.avatarUrl}
              size="md"
              className="size-3/4"
            />
            {/* The brand crown on the member's picture. */}
            <Crown
              aria-hidden="true"
              className="absolute end-0.5 bottom-0.5 size-3.5 fill-gold-shine text-gold-shine"
            />
          </>
        ) : (
          <CircleUserRound aria-hidden="true" className="size-3/4" />
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 flex w-72 max-w-screen flex-col gap-0.5 rounded-xl bg-popover p-1.5 text-foreground shadow-floating data-[state=closed]:animate-fade-out data-[state=open]:animate-menu-in"
        >
          <DropdownMenu.Item asChild className={cn(itemClass, 'min-h-16 py-2')}>
            <Link href="/account/settings" data-testid="account-menu-card">
              <Avatar
                username={profile?.username ?? null}
                url={profile?.avatarUrl ?? null}
                size="md"
              />
              <span className="flex min-w-0 flex-col">
                {profile?.username && (
                  <span dir="ltr" className="truncate text-start font-semibold">
                    {profile.username}
                  </span>
                )}
                {/* "…" while asking; nothing when it could not be read. */}
                {(!state || state.kyc) && (
                  <span
                    className="flex items-center gap-1 text-sm text-muted-foreground"
                    data-testid="account-verification"
                  >
                    {verified && (
                      <BadgeCheck aria-hidden="true" className="size-4 shrink-0 text-primary" />
                    )}
                    {labels.verification}
                    {': '}
                    {state?.kyc ? labels.kyc[state.kyc] : '…'}
                  </span>
                )}
                {level && (
                  <span className="text-sm text-muted-foreground" data-testid="account-level-line">
                    {labels.level}
                    {': '}
                    {level}
                  </span>
                )}
              </span>
              <ChevronRight
                aria-hidden="true"
                className="ms-auto size-5 shrink-0 text-muted-foreground rtl:-scale-x-100"
              />
            </Link>
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="mx-3 my-1 h-px bg-border" />
          <MenuLink href={screens.levels} icon={Gauge}>
            {labels.levels}
          </MenuLink>
          <MenuLink href={screens.settings} icon={Settings}>
            {labels.settings}
          </MenuLink>
          <MenuLink href={screens.support} icon={LifeBuoy}>
            {labels.support}
          </MenuLink>
          {state?.admin && (
            <MenuLink href={ADMIN_PATH} icon={ShieldHalf}>
              {labels.admin}
            </MenuLink>
          )}
          <DropdownMenu.Separator className="mx-3 my-1 h-px bg-border" />
          <DropdownMenu.Item
            onSelect={() => void signOut()}
            className={cn(itemClass, 'text-destructive')}
            data-testid="account-sign-out"
          >
            <LogOut
              aria-hidden="true"
              strokeWidth={1.75}
              className="size-5 shrink-0 rtl:-scale-x-100"
            />
            {labels.signOut}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
