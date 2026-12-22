import { ArrowDown, Play } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { Crown } from '@/components/landing/crown';
import { HowSteps } from '@/components/landing/how-steps';
import { Rows } from '@/components/landing/rows';
import { buttonStyles, ctaButton as cta } from '@/components/ui/button-styles';
import { SpaceBadge } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { landingMetadata } from '@/lib/landing-seo';
import { readLocale } from '@/lib/read-locale';
import { cn } from '@/lib/utils';

const steps = ['one', 'two', 'three'] as const;
const features = ['managed', 'demo', 'academy', 'challenges', 'team', 'levels'] as const;
const facts = ['published', 'stopLoss', 'deposit', 'withdrawal'] as const;
const questions = ['deposit', 'withdraw', 'guaranteed', 'referral'] as const;

export async function generateMetadata({ params }: PageProps<'/[locale]'>): Promise<Metadata> {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'landing' });
  return {
    ...landingMetadata(locale, '/', t('metaTitle'), t('subline')),
    title: { absolute: t('metaTitle') },
  };
}

export default async function LandingPage({ params }: PageProps<'/[locale]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'landing' });
  const spaces = await getTranslations({ locale, namespace: 'spaces' });

  return (
    <>
      <section className="relative isolate flex flex-col items-center overflow-hidden bg-background px-4 pt-16 pb-20 text-center text-foreground">
        <span
          aria-hidden="true"
          translate="no"
          dir="ltr"
          className="pointer-events-none absolute inset-x-0 top-24 -z-10 text-center display-word whitespace-nowrap text-foreground/5 select-none"
        >
          King4Trade
        </span>
        <div className="relative flex w-full flex-col items-center">
          <div
            aria-hidden="true"
            className="absolute inset-x-0 -bottom-16 mx-auto h-30 w-260 max-w-full horizon-glow"
          />
          <Crown className="relative w-64 md:w-96" />
        </div>
        <h1 className="mt-10 max-w-4xl display-hero text-balance">
          {t('headline')} <span className="text-gold">{t('headlineAccent')}</span>
        </h1>
        <p className="mt-5 max-w-2xl text-lg text-pretty text-muted-foreground">{t('subline')}</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/sign-up" className={cn(buttonStyles(), cta)}>
            <Play aria-hidden="true" className="size-5 shrink-0" />
            {t('tryDemo')}
          </Link>
          <a href="#how" className={cn(buttonStyles({ variant: 'secondary' }), cta)}>
            <ArrowDown aria-hidden="true" className="size-5 shrink-0" />
            {t('howItWorks')}
          </a>
        </div>
        <p className="mt-6 max-w-xl text-sm text-pretty text-muted-foreground">{t('risk')}</p>
      </section>

      <section
        id="how"
        aria-labelledby="how-title"
        className="scroll-mt-16 bg-background text-foreground"
      >
        <HowSteps
          title={t('howItWorks')}
          steps={steps.map((id) => ({
            id,
            title: t(`steps.${id}.title`),
            text: t(`steps.${id}.text`),
          }))}
        />
      </section>

      <section aria-labelledby="results-title" className="bg-background px-4 py-20 text-foreground">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 text-center">
          <h2 id="results-title" className="display-title text-balance">
            {t('results.title')}
          </h2>
          <p className="text-lg text-pretty text-muted-foreground">{t('results.text')}</p>
        </div>
      </section>

      <section aria-labelledby="spaces-title" className="bg-background px-4 py-20 text-foreground">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-8">
          <h2 id="spaces-title" className="text-center display-title text-balance">
            {t('spaces.title')}
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            <article data-space="demo" className="flex flex-col gap-3 rounded-2xl bg-card p-6">
              <SpaceBadge className="self-start">{spaces('demoBadge')}</SpaceBadge>
              <h3 className="text-xl font-semibold">{t('spaces.practice.title')}</h3>
              <p className="text-base text-pretty text-muted-foreground">
                {t('spaces.practice.text')}
              </p>
            </article>
            <article data-space="real" className="flex flex-col gap-3 rounded-2xl bg-card p-6">
              <h3 className="text-xl font-semibold">{t('spaces.real.title')}</h3>
              <p className="text-base text-pretty text-muted-foreground">{t('spaces.real.text')}</p>
            </article>
          </div>
        </div>
      </section>

      <section
        aria-labelledby="features-title"
        className="bg-background px-4 py-20 text-foreground"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
          <h2 id="features-title" className="text-center display-title text-balance">
            {t('features.title')}
          </h2>
          <Rows
            rows={features.map((id) => ({
              id,
              title: t(`features.${id}.title`),
              text: t(`features.${id}.text`),
            }))}
          />
        </div>
      </section>

      <section aria-labelledby="security-title" className="bg-background px-4 text-foreground">
        <h2 id="security-title" className="py-12 text-center display-title text-balance">
          {t('security.title')}
        </h2>
        <ul className="mx-auto flex w-full max-w-3xl flex-col">
          {facts.map((fact) => (
            <li key={fact} className="flex min-h-96 items-center justify-center md:min-h-140">
              <p className="text-center display-title text-balance">{t(`security.${fact}`)}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="faq-title" className="bg-background px-4 py-20 text-foreground">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
          <h2 id="faq-title" className="text-center display-title text-balance">
            {t('faq.title')}
          </h2>
          <Rows
            rows={questions.map((id) => ({
              id,
              title: t(`faq.${id}.question`),
              text: t(`faq.${id}.answer`),
            }))}
          />
        </div>
      </section>

      <section
        aria-labelledby="cta-title"
        className="bg-background px-4 py-24 text-center text-foreground"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-8">
          <h2 id="cta-title" className="display-title text-balance">
            {t('cta')}
          </h2>
          <Link href="/sign-up" className={cn(buttonStyles(), cta)}>
            <Play aria-hidden="true" className="size-5 shrink-0" />
            {t('tryDemo')}
          </Link>
        </div>
      </section>
    </>
  );
}
