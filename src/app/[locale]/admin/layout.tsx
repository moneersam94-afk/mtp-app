import { AdminShell } from '@/components/admin/admin-shell';
import { readLocale } from '@/lib/read-locale';

// Every admin page checks the permission itself, through the database function it reads:
// a page the caller may not see answers "not found".
export default async function AdminLayout({ children, params }: LayoutProps<'/[locale]/admin'>) {
  await readLocale(params);
  return <AdminShell>{children}</AdminShell>;
}
