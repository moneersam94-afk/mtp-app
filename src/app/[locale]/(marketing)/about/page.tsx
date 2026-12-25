import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { TrustPage } from '@/components/landing/trust-page';
import { landingMetadata } from '@/lib/landing-seo';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/about'>): Promise<Metadata> {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'landing.trust' });
  return {
    ...landingMetadata(locale, '/about', t('about.title'), t('about.p1')),
    title: t('about.title'),
  };
}

export default async function About({ params }: PageProps<'/[locale]/about'>) {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'landing' });
  return (
    <TrustPage title={t('trust.about.title')}>
      {(['p1', 'p2', 'p3'] as const).map((p) => (
        <p key={p} className="text-lg text-pretty">
          {t(`trust.about.${p}`)}
        </p>
      ))}
      <ul className="flex flex-col gap-1">
        <li>
          {t('footer.contact')}:{' '}
          <a href="mailto:support@king4trade.com" className="underline underline-offset-4">
            support@king4trade.com
          </a>
        </li>
        <li>
          {t('footer.abuse')}:{' '}
          <a href="mailto:abuse@king4trade.com" className="underline underline-offset-4">
            abuse@king4trade.com
          </a>
        </li>
      </ul>
      <p className="text-sm text-muted-foreground">{t('trust.about.legal')}</p>
    </TrustPage>
  );
}
