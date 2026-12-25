import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { LegalDocument } from '@/components/landing/trust-page';
import { landingMetadata } from '@/lib/landing-seo';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/terms'>): Promise<Metadata> {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'landing.trust' });
  return {
    ...landingMetadata(locale, '/terms', t('links.terms'), t('terms.intro')),
    title: t('links.terms'),
  };
}

const sections = [
  'eligibility',
  'service',
  'demo',
  'security',
  'deposits',
  'trades',
  'records',
  'withdrawals',
  'referral',
  'prohibited',
  'suspension',
  'liability',
  'changes',
  'law',
  'contact',
] as const;

export default async function Page({ params }: PageProps<'/[locale]/terms'>) {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'landing.trust' });
  return (
    <LegalDocument
      title={t('links.terms')}
      updated={t('legal.updated')}
      draft={t('legal.draft')}
      intro={t('terms.intro')}
      sections={sections.map((key) => ({
        key,
        title: t(`terms.sections.${key}.title`),
        body: t(`terms.sections.${key}.body`),
      }))}
    />
  );
}
