'use client';

import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { counterpart, spaceOf, spaces, type Space } from '@/lib/navigation';
import { rememberPreference, SPACE_COOKIE } from '@/lib/preferences';
import { cn } from '@/lib/utils';

type Props = {
  space: Space;
  label: string;
  names: Record<Space, string>;
};

/**
 * Real / Demo, in the middle of the top bar. Inside a space it opens the same place in the
 * other one; on a shared screen (academy, team, account) it changes the tint in place.
 */
export function SpaceSwitcher({ space, label, names }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const shared = spaceOf(pathname) === null;
  // Real first: the order stays the same in both languages, only the direction flips.
  const order: Space[] = [...spaces].reverse();

  return (
    <nav aria-label={label}>
      <ul className="flex rounded-full bg-muted p-1">
        {order.map((item) => {
          const active = item === space;
          return (
            <li key={item}>
              <Link
                // Typed routes cannot see a path built at run time; it is always a screen.
                href={counterpart(pathname, item) as '/real/wallet'}
                aria-current={active ? 'true' : undefined}
                data-testid={`space-${item}`}
                onClick={(event) => {
                  rememberPreference(SPACE_COOKIE, item);
                  if (shared) {
                    event.preventDefault();
                    if (!active) router.refresh();
                  }
                }}
                className={cn(
                  'flex min-h-touch pressable items-center justify-center rounded-full px-2.5 tab-label font-semibold whitespace-nowrap sm:px-4',
                  active
                    ? 'bg-card text-primary shadow-floating'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {names[item]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
