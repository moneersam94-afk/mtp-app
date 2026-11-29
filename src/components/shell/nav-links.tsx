'use client';

import {
  Bell,
  BookOpen,
  ChartCandlestick,
  ChevronRight,
  Gauge,
  House,
  LifeBuoy,
  ListChecks,
  Network,
  Settings,
  Ticket,
  Trophy,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

import { Link, usePathname } from '@/i18n/navigation';
import { isCurrent, screens, type Screen } from '@/lib/navigation';
import { cn } from '@/lib/utils';

const icons: Record<Screen, LucideIcon> = {
  demoHome: House,
  demoTrading: ChartCandlestick,
  demoTrades: Ticket,
  academy: BookOpen,
  challenges: Trophy,
  realHome: House,
  realTrades: Ticket,
  wallet: Wallet,
  results: ListChecks,
  team: Network,
  levels: Gauge,
  notifications: Bell,
  settings: Settings,
  support: LifeBuoy,
};

type Props = {
  variant: 'tabs' | 'sidebar' | 'list';
  items: readonly { screen: Screen; label: string }[];
};

const listClass = {
  tabs: 'grid auto-cols-fr grid-flow-col',
  sidebar: 'flex flex-col gap-1',
  list: 'divide-y rounded-xl bg-card px-4',
};

const linkClass = {
  tabs: 'min-h-14 flex-col justify-center gap-1 px-0.5 py-1 text-center tab-label',
  sidebar: 'min-h-11 gap-3 rounded-md px-3',
  list: 'min-h-14 gap-3',
};

export function NavLinks({ variant, items }: Props) {
  const pathname = usePathname();

  return (
    <ul className={listClass[variant]}>
      {items.map(({ screen, label }) => {
        const Icon = icons[screen];
        const current = isCurrent(screen, pathname);

        return (
          <li key={screen} className="min-w-0">
            <Link
              href={screens[screen]}
              aria-current={current ? 'page' : undefined}
              className={cn(
                'flex pressable items-center -outline-offset-2 hover:bg-muted',
                linkClass[variant],
                current
                  ? 'text-primary'
                  : variant === 'list'
                    ? 'text-foreground'
                    : 'text-muted-foreground',
              )}
            >
              <Icon
                aria-hidden="true"
                strokeWidth={current ? 2.5 : 1.75}
                className="size-5 shrink-0"
              />
              {/* The underline marks the current screen without relying on color. */}
              <span
                className={cn(
                  current && 'underline decoration-2 underline-offset-4',
                  variant !== 'tabs' && 'min-w-0',
                )}
              >
                {label}
              </span>
              {variant === 'list' && (
                <ChevronRight
                  aria-hidden="true"
                  className="ms-auto size-5 shrink-0 text-muted-foreground rtl:-scale-x-100"
                />
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
