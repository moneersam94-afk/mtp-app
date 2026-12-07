import { redirect } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';

// The avatar menu's "Admin panel" opens here; the first admin area is the trades. Each
// area checks its own permission.
export default async function AdminPage({ params }: PageProps<'/[locale]/admin'>) {
  const locale = await readLocale(params);
  redirect({ href: '/admin/trades', locale });
}
