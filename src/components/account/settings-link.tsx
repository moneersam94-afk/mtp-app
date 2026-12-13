'use client';

import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

export type SettingsHref =
  | '/account/settings/profile'
  | '/account/settings/identity'
  | '/account/settings/security'
  | '/account/settings/notifications'
  | '/account/settings/close-account'
  | '/account/levels'
  | '/account/team';

/**
 * One row of the account's list: an icon, a name, what it is set to now, and the way in.
 * The section open on the large-screen side pane is marked as the current page.
 */
export function SettingsLink({
  href,
  icon,
  label,
  value,
  valueTone = 'muted',
  testId,
}: {
  href: SettingsHref;
  icon: ReactNode;
  label: string;
  value?: ReactNode;
  valueTone?: 'muted' | 'attention';
  testId?: string;
}) {
  const current = usePathname() === href;

  // The row's divider sits on this wrapper, so the rounded press area never bends it.
  return (
    <div>
      <Link
        href={href}
        aria-current={current ? 'page' : undefined}
        data-testid={testId}
        className="-mx-2 flex min-h-14 pressable items-center gap-3 rounded-lg px-2 py-2 text-foreground -outline-offset-2 hover:bg-muted aria-[current=page]:bg-muted"
      >
        {icon}
        {/* The value sits at the end of the line, and under the name when the line is full. */}
        <span className="flex min-w-0 grow flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0 wrap-anywhere">{label}</span>
          {value && (
            <span
              className={cn(
                'min-w-0 text-sm wrap-anywhere',
                valueTone === 'attention' ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              {value}
            </span>
          )}
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-5 shrink-0 text-muted-foreground rtl:-scale-x-100"
        />
      </Link>
    </div>
  );
}
