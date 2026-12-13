'use client';

import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';

import { Link, usePathname } from '@/i18n/navigation';

const HUB = '/account/settings';

/**
 * The side pane with every section of the account, beside the open one on large screens
 * (Apple: the settings' sections stay on screen and show the current one). The account
 * screen itself shows the list in its own place, so the pane stays out there.
 */
export function SettingsAside({ children }: { children: ReactNode }) {
  if (usePathname() === HUB) return null;
  // The list inside is the named navigation; this box only places it.
  return (
    <div className="sticky top-20 hidden w-80 shrink-0 self-start lg:flex lg:flex-col">
      {children}
    </div>
  );
}

/** A section's title, under the way back to the account on phones. */
export function SettingsSubHeader({
  back,
  title,
  intro,
}: {
  back: string;
  title: string;
  intro?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <Link
        href={HUB}
        className="-ms-2 inline-flex min-h-touch items-center gap-1 self-start rounded-full ps-1 pe-3 font-semibold text-primary lg:hidden"
      >
        <ChevronLeft aria-hidden="true" className="size-5 ltr:rotate-180" />
        {back}
      </Link>
      <h1 className="text-2xl font-semibold">{title}</h1>
      {intro && <p className="text-muted-foreground">{intro}</p>}
    </div>
  );
}
