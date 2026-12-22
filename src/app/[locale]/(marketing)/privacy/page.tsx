import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { LegalDocument } from '@/components/landing/trust-page';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/privacy'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'landing.trust' });
  return { title: t('links.privacy') };
}

const sections = [
  'collect',
  'why',
  'public',
  'sharing',
  'kyc',
  'cookies',
  'retention',
  'rights',
  'security',
  'transfers',
  'children',
  'changes',
  'contact',
] as const;

export default async function Page({ params }: PageProps<'/[locale]/privacy'>) {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'landing.trust' });
  return (
    <LegalDocument
      title={t('links.privacy')}
      updated={t('legal.updated')}
      draft={t('legal.draft')}
      intro={t('privacy.intro')}
      sections={sections.map((key) => ({
        key,
        title: t(`privacy.sections.${key}.title`),
        body: t(`privacy.sections.${key}.body`),
      }))}
    />
  );
}
