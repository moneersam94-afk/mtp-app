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
  list: 'divide-y border-y',
};

const linkClass = {
  // The label size is capped: five tabs must fit a 320 px screen, and Apple keeps tab
  // titles from growing with the text size (typography 6).
  tabs: 'min-h-14 flex-col justify-center gap-1 px-0.5 py-1 text-center text-[max(11px,min(0.8125rem,3.5vw))] leading-tight text-foreground/80',
  sidebar: 'min-h-11 gap-3 rounded-lg px-3 text-foreground/80',
  list: 'min-h-14 gap-3 px-2',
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
                'flex items-center hover:bg-muted active:bg-border',
                linkClass[variant],
                current && 'text-space-text',
              )}
            >
              <Icon
                aria-hidden="true"
                strokeWidth={current ? 2.5 : 1.75}
                className={variant === 'tabs' ? 'size-[22px] shrink-0' : 'size-5 shrink-0'}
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
