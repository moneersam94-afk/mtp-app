import { Award, ExternalLink } from 'lucide-react';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { CertificateCard } from '@/components/academy/certificate-card';
import { ClaimCertificate } from '@/components/academy/claim-certificate';
import { ShareInvite } from '@/components/team/share-invite';
import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState, Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { certificatePath, titleOf, type MyCertificates } from '@/lib/academy';
import { readLocale } from '@/lib/read-locale';
import { siteOrigin } from '@/lib/site-origin';
import { supabaseServer } from '@/lib/supabase/server';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/academy/certificates'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'academy' });
  return { title: t('certificates.title') };
}

// The subscriber's certificates: claim one for each finished path, then share its public
// page. The database decides what is finished and issues the certificate.
export default async function Page({ params }: PageProps<'/[locale]/academy/certificates'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'academy' });
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_my_academy_certificates');
  const mine = data as unknown as MyCertificates | null;
  const messages = await getMessages({ locale });
  const origin = await siteOrigin();

  return (
    <>
      <Link
        href="/academy"
        className="inline-flex min-h-11 items-center self-start underline underline-offset-4"
      >
        {t('back')}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('certificates.title')}</h1>
        <p className="text-muted-foreground">{t('certificates.lead')}</p>
      </div>

      {error || !mine ? (
        <Notice kind="error" title={t('error')} />
      ) : mine.paths.length === 0 ? (
        <EmptyState
          icon={Award}
          title={t('certificates.emptyTitle')}
          text={t('certificates.emptyText')}
          action={
            <Link href="/academy" className={buttonStyles({ variant: 'secondary' })}>
              {t('certificates.toAcademy')}
            </Link>
          }
        />
      ) : (
        <div className="flex rise-stagger flex-col gap-6">
          {mine.paths.map((path) => (
            <section
              key={path.id}
              aria-labelledby={`path-${path.id}`}
              className="flex flex-col gap-3"
            >
              <h2 id={`path-${path.id}`} className="font-semibold">
                {titleOf(path, locale)}
              </h2>
              {path.certificate ? (
                <>
                  <CertificateCard locale={locale} certificate={path.certificate} />
                  <ShareInvite
                    url={`${origin}${certificatePath(locale, path.certificate.code, mine.referral_code)}`}
                    message={t('certificates.shareMessage', { path: titleOf(path, locale) })}
                    label={t('certificates.share')}
                    copied={t('certificates.copied')}
                  />
                  <a
                    href={certificatePath(locale, path.certificate.code)}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex min-h-11 items-center gap-2 self-start font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    {t('certificates.open')}
                    <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
                  </a>
                </>
              ) : (
                <div className="rounded-2xl bg-card p-5">
                  <NextIntlClientProvider
                    messages={{ academy: { certificates: messages.academy.certificates } }}
                  >
                    <ClaimCertificate
                      pathId={path.id}
                      username={mine.username}
                      verifiedName={mine.verified_name}
                    />
                  </NextIntlClientProvider>
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
