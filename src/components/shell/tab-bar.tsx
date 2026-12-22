'use client';

import {
  ChartCandlestick,
  GraduationCap,
  Spade,
  UsersRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

import { Link, usePathname } from '@/i18n/navigation';
import { currentTab, screens, tabNames, tabScreens, type Space, type Tab } from '@/lib/navigation';
import { cn } from '@/lib/utils';

const icons: Record<Tab, LucideIcon> = {
  wallet: Wallet,
  trading: ChartCandlestick,
  casino: Spade,
  team: UsersRound,
  academy: GraduationCap,
};

// Written out so Tailwind finds each class.
const indicatorPositions = ['tab-pos-0', 'tab-pos-1', 'tab-pos-2', 'tab-pos-3', 'tab-pos-4'];

type Props = {
  space: Space;
  variant: 'bar' | 'sidebar';
  labels: Record<Tab, string>;
};

/** The five tabs: a bar at the bottom of a phone, a sidebar on a large screen. */
export function TabBar({ space, variant, labels }: Props) {
  const current = currentTab(space, usePathname());
  const index = current ? tabNames.indexOf(current) : -1;

  const list = (
    <ul className={variant === 'bar' ? 'relative grid grid-cols-5' : 'flex flex-col gap-1'}>
      {tabNames.map((tab) => {
        const Icon = icons[tab];
        const active = tab === current;
        return (
          <li key={tab} className="min-w-0">
            <Link
              href={screens[tabScreens[space][tab][0]]}
              aria-current={active ? 'page' : undefined}
              data-testid={`tab-${tab}`}
              className={cn(
                'relative flex pressable items-center -outline-offset-2',
                variant === 'bar'
                  ? 'min-h-13 flex-col justify-center gap-0.5 px-0.5 pt-1 pb-0.5 text-center tab-label'
                  : 'min-h-11 gap-3 rounded-lg px-3 hover:bg-muted',
                active
                  ? variant === 'bar'
                    ? 'text-primary'
                    : 'bg-muted font-semibold text-primary'
                  : 'text-muted-foreground',
              )}
            >
              <Icon
                aria-hidden="true"
                strokeWidth={active ? 2.25 : 1.75}
                className={cn('shrink-0', variant === 'bar' ? 'size-6' : 'size-5')}
              />
              <span className={cn('min-w-0', active && variant === 'bar' && 'font-semibold')}>
                {labels[tab]}
              </span>
              {active && variant === 'bar' && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0.5 size-1 rounded-full bg-current"
                />
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );

  if (variant !== 'bar') return list;

  // The active pill slides under the tabs instead of jumping (direction A).
  return (
    <div className="relative">
      {index >= 0 && (
        <span aria-hidden="true" className={cn('tab-indicator', indicatorPositions[index])} />
      )}
      {list}
    </div>
  );
}
