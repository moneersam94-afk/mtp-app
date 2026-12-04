import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';

import { AdminShell } from '@/components/admin/admin-shell';
import { readLocale } from '@/lib/read-locale';

// Every admin page checks the permission itself, through the database function it reads:
// a page the caller may not see answers "not found". The admin texts reach the browser
// only here, so the rest of the app never downloads them.
export default async function AdminLayout({ children, params }: LayoutProps<'/[locale]/admin'>) {
  await readLocale(params);
  const { language, money, auth, admin } = await getMessages();

  return (
    <NextIntlClientProvider messages={{ language, money, auth, admin }}>
      <AdminShell>{children}</AdminShell>
    </NextIntlClientProvider>
  );
}
