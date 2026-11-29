import type { ReactNode } from 'react';

import { buttonStyles } from '@/components/ui/button-styles';
import { Link } from '@/i18n/navigation';

export function ButtonLink({ href, children }: { href: '/'; children: ReactNode }) {
  return (
    <Link
      href={href}
      // "/" answers with a redirect that depends on cookies, so it must not be prefetched.
      prefetch={false}
      className={buttonStyles()}
    >
      {children}
    </Link>
  );
}
