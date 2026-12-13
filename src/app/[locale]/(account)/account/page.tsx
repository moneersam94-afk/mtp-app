import { redirect } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';

/** The account lives on one screen with its settings (redesign step 10). */
export default async function AccountPage({ params }: PageProps<'/[locale]/account'>) {
  const locale = await readLocale(params);
  redirect({ href: '/account/settings', locale });
}
