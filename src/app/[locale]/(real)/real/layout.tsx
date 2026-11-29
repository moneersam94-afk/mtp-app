import { RememberSpace } from '@/components/shell/remember-space';
import { Shell } from '@/components/shell/shell';
import { readLocale } from '@/lib/read-locale';

export default async function RealLayout({ children, params }: LayoutProps<'/[locale]/real'>) {
  await readLocale(params);

  return (
    <Shell space="real" area="space">
      <RememberSpace space="real" />
      {children}
    </Shell>
  );
}
