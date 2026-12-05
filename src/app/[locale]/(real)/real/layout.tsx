import { RememberSpace } from '@/components/shell/remember-space';
import { Shell } from '@/components/shell/shell';
import { readMyProfile } from '@/lib/my-profile';
import { readLocale } from '@/lib/read-locale';

export default async function RealLayout({ children, params }: LayoutProps<'/[locale]/real'>) {
  await readLocale(params);
  const profile = await readMyProfile();

  return (
    <Shell space="real" area="space" profile={profile}>
      <RememberSpace space="real" />
      {children}
    </Shell>
  );
}
