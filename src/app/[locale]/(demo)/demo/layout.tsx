import { RememberSpace } from '@/components/shell/remember-space';
import { Shell } from '@/components/shell/shell';
import { readMyProfile } from '@/lib/my-profile';
import { readLocale } from '@/lib/read-locale';

export default async function DemoLayout({ children, params }: LayoutProps<'/[locale]/demo'>) {
  await readLocale(params);
  const profile = await readMyProfile();

  return (
    <Shell space="demo" area="space" profile={profile}>
      <RememberSpace space="demo" />
      {children}
    </Shell>
  );
}
