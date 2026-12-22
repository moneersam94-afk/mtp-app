import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { buttonStyles } from '@/components/ui/button-styles';
import { Link } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';

const steps = ['one', 'two', 'three'] as const;

export async function generateMetadata({ params }: PageProps<'/[locale]'>): Promise<Metadata> {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'landing' });
  return { title: { absolute: t('metaTitle') } };
}

export default async function LandingPage({ params }: PageProps<'/[locale]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'landing' });

  return (
    <>
      <section className="mx-auto flex w-full max-w-3xl flex-col items-center gap-6 px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold text-balance">
          {t('headline')} <span className="text-gold">{t('headlineAccent')}</span>
        </h1>
        <p className="max-w-2xl text-lg text-pretty text-muted-foreground">{t('subline')}</p>
        <div className="flex flex-wrap justify-center gap-3">
          <Link href="/sign-up" className={buttonStyles()}>
            {t('tryDemo')}
          </Link>
          <a href="#how" className={buttonStyles({ variant: 'secondary' })}>
            {t('howItWorks')}
          </a>
        </div>
        <p className="max-w-xl text-sm text-muted-foreground">{t('risk')}</p>
      </section>

      <section
        id="how"
        aria-labelledby="how-title"
        className="mx-auto flex w-full max-w-3xl scroll-mt-4 flex-col gap-6 px-4 pb-16"
      >
        <h2 id="how-title" className="text-xl font-semibold">
          {t('howItWorks')}
        </h2>
        <ol className="flex flex-col gap-4">
          {steps.map((step) => (
            <li key={step} className="rounded-xl bg-muted p-5">
              <strong>{t(`steps.${step}.title`)}</strong> {t(`steps.${step}.text`)}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
