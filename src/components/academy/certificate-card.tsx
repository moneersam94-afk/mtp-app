import { Award } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Wordmark } from '@/components/brand/logo';
import type { Locale } from '@/i18n/routing';
import { formatCertificateCode, textOf, type AcademyCertificate } from '@/lib/academy';

/** The day a certificate was issued, the same for everyone who opens it (UTC). */
export function issuedOn(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(iso));
}

/**
 * A certificate as its holder and anyone checking it see it: who, which path, when, and the
 * code that checks it. Plain on purpose, as approved: the brand, a medal and the facts.
 */
export async function CertificateCard({
  locale,
  certificate,
}: {
  locale: Locale;
  certificate: AcademyCertificate;
}) {
  const t = await getTranslations({ locale, namespace: 'certificate' });
  return (
    <article
      className="flex flex-col items-center gap-4 rounded-2xl bg-card px-5 py-8 text-center"
      data-testid="certificate"
    >
      <Award aria-hidden="true" className="size-12 text-gold" />
      <p className="text-sm font-semibold text-muted-foreground">
        {t.rich('academy', { brand: () => <Wordmark /> })}
      </p>
      <h2 className="text-xl font-semibold">{t('heading')}</h2>
      <div className="flex flex-col gap-1">
        <p className="text-muted-foreground">{t('certifies')}</p>
        <p className="text-2xl font-semibold break-words" data-testid="certificate-name">
          <bdi>{certificate.name}</bdi>
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-muted-foreground">{t('finished')}</p>
        <p className="text-lg font-semibold">{textOf(certificate, 'path_title', locale)}</p>
      </div>
      <dl className="grid w-full grid-cols-2 gap-3 border-t border-border pt-4 text-sm">
        <div className="flex flex-col gap-1">
          <dt className="text-muted-foreground">{t('issued')}</dt>
          <dd className="font-semibold tabular-nums">{issuedOn(certificate.issued_at, locale)}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-muted-foreground">{t('code')}</dt>
          <dd className="font-semibold tabular-nums" dir="ltr" translate="no">
            {formatCertificateCode(certificate.code)}
          </dd>
        </div>
      </dl>
    </article>
  );
}
