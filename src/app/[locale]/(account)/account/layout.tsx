import { RememberedSpaceShell } from '@/components/shell/remembered-space-shell';
import { readLocale } from '@/lib/read-locale';

export default async function AccountLayout({
  children,
  params,
}: LayoutProps<'/[locale]/account'>) {
  await readLocale(params);
  return <RememberedSpaceShell>{children}</RememberedSpaceShell>;
}
