'use client';

import type { ReactNode } from 'react';

import { Link, usePathname } from '@/i18n/navigation';

/** The trophy next to the bell: the challenges, shared by both spaces. */
export function TrophyLink({
  href,
  label,
  className,
  children,
}: {
  href: '/challenges';
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const current = usePathname() === href;

  return (
    <Link
      href={href}
      aria-label={label}
      aria-current={current ? 'page' : undefined}
      data-testid="challenges-link"
      className={className}
    >
      {children}
    </Link>
  );
}
