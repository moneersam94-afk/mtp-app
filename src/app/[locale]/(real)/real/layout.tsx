import { RememberSpace } from '@/components/shell/remember-space';
import { Shell } from '@/components/shell/shell';
import { readMyNotificationBadge } from '@/lib/my-notifications';
import { readMyProfile } from '@/lib/my-profile';
import { readLocale } from '@/lib/read-locale';

export default async function RealLayout({ children, params }: LayoutProps<'/[locale]/real'>) {
  await readLocale(params);
  const [profile, notifications] = await Promise.all([readMyProfile(), readMyNotificationBadge()]);

  return (
    <Shell space="real" area="space" profile={profile} notifications={notifications}>
      <RememberSpace space="real" />
      {children}
    </Shell>
  );
}
