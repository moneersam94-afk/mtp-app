import { RememberSpace } from '@/components/shell/remember-space';
import { Shell } from '@/components/shell/shell';
import { readLocale } from '@/lib/read-locale';

export default async function DemoLayout({ children, params }: LayoutProps<'/[locale]/demo'>) {
  await readLocale(params);

  return (
    <Shell space="demo" area="space">
      <RememberSpace space="demo" />
      {children}
    </Shell>
  );
}
