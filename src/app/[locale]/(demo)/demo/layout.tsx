import { RememberSpace } from '@/components/shell/remember-space';
import { Shell } from '@/components/shell/shell';
import { readMyNotificationBadge } from '@/lib/my-notifications';
import { readMyProfile } from '@/lib/my-profile';
import { readLocale } from '@/lib/read-locale';

export default async function DemoLayout({ children, params }: LayoutProps<'/[locale]/demo'>) {
  await readLocale(params);
  const [profile, notifications] = await Promise.all([readMyProfile(), readMyNotificationBadge()]);

  return (
    <Shell space="demo" area="space" profile={profile} notifications={notifications}>
      <RememberSpace space="demo" />
      {children}
    </Shell>
  );
}
