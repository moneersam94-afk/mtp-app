import { cookies } from 'next/headers';
import type { ReactNode } from 'react';

import { readMyNotificationBadge } from '@/lib/my-notifications';
import { readMyProfile } from '@/lib/my-profile';
import { parseSpace, SPACE_COOKIE } from '@/lib/preferences';

import { Shell } from './shell';

/**
 * The frame of the screens both spaces share (team, academy, challenges, account): they keep
 * the tint and the tabs of the space chosen last.
 */
export async function RememberedSpaceShell({ children }: { children: ReactNode }) {
  const space = parseSpace((await cookies()).get(SPACE_COOKIE)?.value);
  const [profile, notifications] = await Promise.all([readMyProfile(), readMyNotificationBadge()]);

  return (
    <Shell space={space} profile={profile} notifications={notifications}>
      {children}
    </Shell>
  );
}
