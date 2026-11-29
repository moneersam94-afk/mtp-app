import { cookies } from 'next/headers';

import { Shell } from '@/components/shell/shell';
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

  return (
    <Shell space={space} area="account">
      {children}
    </Shell>
  );
}
