import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { PendingDocument } from '@/components/landing/trust-page';
import { landingMetadata } from '@/lib/landing-seo';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/terms'>): Promise<Metadata> {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'landing.trust' });
  return {
    ...landingMetadata(locale, '/terms', t('links.terms'), t('pending.body')),
    title: t('links.terms'),
  };
}

export default async function Page({ params }: PageProps<'/[locale]/terms'>) {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'landing.trust' });
  return (
    <PendingDocument title={t('links.terms')} body={t('pending.body')} ask={t('pending.ask')} />
  );
}
