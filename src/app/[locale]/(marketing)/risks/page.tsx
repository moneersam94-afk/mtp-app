import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { TrustPage } from '@/components/landing/trust-page';
import { landingMetadata } from '@/lib/landing-seo';
import { readLocale } from '@/lib/read-locale';

const items = [
  'market',
  'lossLimit',
  'noGuarantee',
  'pastResults',
  'fees',
  'network',
  'custody',
  'withdrawal',
  'regulation',
  'notAdvice',
  'ourAdvice',
] as const;

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/risks'>): Promise<Metadata> {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'landing.trust' });
  return {
    ...landingMetadata(locale, '/risks', t('risks.title'), t('risks.intro')),
    title: t('risks.title'),
  };
}

/** The risk disclosure approved by the owner and the lawyer (2026-12-22). */
export default async function Risks({ params }: PageProps<'/[locale]/risks'>) {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'landing' });
  return (
    <TrustPage title={t('trust.risks.title')}>
      <p className="text-lg text-pretty text-muted-foreground">{t('trust.risks.intro')}</p>
      <dl className="flex flex-col divide-y divide-border border-y border-border">
        {items.map((item) => (
          <div key={item} className="flex flex-col gap-1 py-5">
            <dt className="font-semibold">{t(`trust.risks.items.${item}.title`)}</dt>
            <dd className="text-pretty text-muted-foreground">
              {t(`trust.risks.items.${item}.body`)}
            </dd>
          </div>
        ))}
      </dl>
    </TrustPage>
  );
}
