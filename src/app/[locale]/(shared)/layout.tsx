import { RememberedSpaceShell } from '@/components/shell/remembered-space-shell';
import { readLocale } from '@/lib/read-locale';

// The academy and the challenges belong to both spaces (redesign step 2).
export default async function SharedLayout({ children, params }: LayoutProps<'/[locale]'>) {
  await readLocale(params);
  return <RememberedSpaceShell>{children}</RememberedSpaceShell>;
}
