import type { ReactNode } from 'react';

import { Link } from '@/i18n/navigation';

export function ButtonLink({ href, children }: { href: '/'; children: ReactNode }) {
  return (
    <Link
      href={href}
      // "/" answers with a redirect that depends on cookies, so it must not be prefetched.
      prefetch={false}
      className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 font-semibold text-primary-foreground hover:opacity-90 active:opacity-80"
    >
      {children}
    </Link>
  );
}
