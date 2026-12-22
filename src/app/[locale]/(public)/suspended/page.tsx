import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/suspended'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'suspendedPage' });
  return { title: t('title') };
}

// Where a frozen account lands (src/proxy.ts signs it out first). No reason is shown.
export default async function Suspended({ params }: PageProps<'/[locale]/suspended'>) {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'suspendedPage' });
  return (
    <>
      <h1 className="text-2xl font-semibold" data-testid="suspended-title">
        {t('title')}
      </h1>
      <Notice title={t('notice')}>
        <p>{t('email')}</p>
        <p>{t('support')}</p>
      </Notice>
      <Link
        href="/sign-in"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t('signIn')}
      </Link>
    </>
  );
}
