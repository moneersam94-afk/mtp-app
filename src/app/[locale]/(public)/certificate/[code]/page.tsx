import { BadgeCheck, SearchX } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { CertificateCard } from '@/components/academy/certificate-card';
import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState, Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { formatCertificateCode, textOf } from '@/lib/academy';
import { readLocale } from '@/lib/read-locale';
import { siteOrigin } from '@/lib/site-origin';

import { loadCertificate } from './load';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/certificate/[code]'>): Promise<Metadata> {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'certificate' });
  const { certificate } = await loadCertificate((await params).code);
  const path = certificate ? textOf(certificate, 'path_title', locale) : '';
  return {
    title: certificate ? t('metaTitle', { path }) : t('notFound'),
    ...(certificate && {
      description: t('metaDescription', { path }),
      // The picture is the same in both languages, at an address the sign-in rules open.
      openGraph: {
        images: [
          {
            url: `${await siteOrigin()}/certificate/${formatCertificateCode(certificate.code)}/image`,
            width: 1200,
            height: 630,
            alt: t('metaTitle', { path }),
          },
        ],
      },
    }),
    // A certificate carries a name: shared by its holder, not listed by search engines.
    robots: { index: false, follow: false },
  };
}

// The public check of a certificate: anyone with the link sees who finished which path and
// when, as the holder chose to show it, and is invited to learn too. The link may carry the
// holder's invitation code; the sign-in rules keep it for the sign-up.
export default async function Page({ params }: PageProps<'/[locale]/certificate/[code]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'certificate' });
  const { certificate, failed } = await loadCertificate((await params).code);

  if (failed) return <Notice kind="error" title={t('error')} />;
  if (!certificate) {
    return <EmptyState icon={SearchX} title={t('notFound')} text={t('notFoundText')} />;
  }

  return (
    <>
      <p
        role="status"
        className="flex items-center gap-2 self-center font-semibold text-profit"
        data-testid="certificate-verified"
      >
        <BadgeCheck aria-hidden="true" className="size-5 shrink-0" />
        {t('verified')}
      </p>
      <CertificateCard locale={locale} certificate={certificate} />
      <section
        aria-labelledby="learn-title"
        className="flex flex-col gap-3 rounded-2xl bg-card p-5"
      >
        <h2 id="learn-title" className="font-semibold">
          {t('learnTitle')}
        </h2>
        <p className="text-muted-foreground">{t('learnText')}</p>
        <Link href="/sign-up" className={buttonStyles({ className: 'self-start' })}>
          {t('learnAction')}
        </Link>
      </section>
    </>
  );
}
