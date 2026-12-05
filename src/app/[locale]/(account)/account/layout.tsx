import { cookies } from 'next/headers';

import { Shell } from '@/components/shell/shell';
import { readMyNotificationBadge } from '@/lib/my-notifications';
import { readMyProfile } from '@/lib/my-profile';
import { parseSpace, SPACE_COOKIE } from '@/lib/preferences';
import { readLocale } from '@/lib/read-locale';

// Shared by both spaces, so the badge and the tabs stay those of the space the person
// came from.
export default async function AccountLayout({
  children,
  params,
}: LayoutProps<'/[locale]/account'>) {
  await readLocale(params);
  const space = parseSpace((await cookies()).get(SPACE_COOKIE)?.value);
  const [profile, notifications] = await Promise.all([readMyProfile(), readMyNotificationBadge()]);

  return (
    <Shell space={space} area="account" profile={profile} notifications={notifications}>
      {children}
    </Shell>
  );
}
