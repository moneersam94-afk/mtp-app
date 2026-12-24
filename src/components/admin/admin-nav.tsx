'use client';

import { useTranslations } from 'next-intl';

import { Link, usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

const sections = [
  'trades',
  'withdrawals',
  'kyc',
  'subscribers',
  'levels',
  'support',
  'challenges',
  'competitions',
  'boards',
  'academy',
  'demo',
  'house',
  'deposits',
  'platform',
  'audit',
  'casino',
] as const;

/** The admin sections, with the open one marked as the app's tab bar marks it. */
export function AdminNav() {
  const t = useTranslations('admin');
  const pathname = usePathname();

  return (
    <nav aria-label={t('navigation')} className="-mx-1 scrollbar-none overflow-x-auto">
      <ul className="flex gap-1 px-1 lg:flex-wrap">
        {sections.map((section) => {
          const href = `/admin/${section}`;
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <li key={section} className="shrink-0">
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-11 pressable items-center rounded-full px-3 text-sm whitespace-nowrap',
                  active
                    ? 'bg-muted font-semibold text-foreground ring-1 ring-tint/50'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {t(`${section}.title`)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
