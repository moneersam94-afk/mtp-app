import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { DocumentViewer, ReviewForms, RevokeForm } from '@/components/admin/kyc-actions';
import { Notice, Tag } from '@/components/ui/display';
import { Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { KYC_LIST_STATUSES, readDocuments, readKycListStatus } from '@/lib/admin/kyc';
import { loadAdminKyc, type AdminKycSubmission } from '@/lib/admin/load';
import type { DocumentType } from '@/lib/kyc';
import { readLocale } from '@/lib/read-locale';
import { cn } from '@/lib/utils';

type Props = PageProps<'/[locale]/admin/kyc'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('kyc.title') };
}

// The identity review (task 1.9). Everything is checked again by the database; opening a
// file is recorded before its link is signed.
export default async function Page({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.kyc' });
  const status = readKycListStatus((await searchParams).status);
  const { submissions, failed } = await loadAdminKyc(status);
  const countries = new Intl.DisplayNames([locale], { type: 'region' });

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('title')}</h1>
        <p className="text-muted-foreground">{t('intro')}</p>
        <nav aria-label={t('title')} className="flex flex-wrap gap-1">
          {KYC_LIST_STATUSES.map((key) => (
            <Link
              key={key}
              href={{ pathname: '/admin/kyc', query: { status: key } }}
              aria-current={key === status ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 pressable items-center rounded-md px-3 hover:bg-muted',
                key === status && 'bg-muted font-semibold',
              )}
            >
              {t(`lists.${key}`)}
            </Link>
          ))}
        </nav>
      </div>
      {failed && <Notice kind="error" title={t('loadFailed')} />}
      {!failed && submissions.length === 0 && <Notice title={t('empty')} />}
      {submissions.map((row) => (
        <Submission
          key={row.id}
          row={row}
          locale={locale}
          country={countries.of(row.country) ?? row.country}
          t={t}
        />
      ))}
    </>
  );
}

function Submission({
  row,
  locale,
  country,
  t,
}: {
  row: AdminKycSubmission;
  locale: Awaited<ReturnType<typeof readLocale>>;
  country: string;
  t: Awaited<ReturnType<typeof getTranslations<'admin.kyc'>>>;
}) {
  const titleId = `kyc-${row.id}`;
  return (
    <article
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-xl bg-card p-4"
      data-testid="admin-kyc"
      data-id={row.id}
      data-status={row.status}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={titleId} className="text-lg font-semibold">
          <bdi>{row.email}</bdi>
        </h2>
        <div className="flex flex-wrap gap-2">
          {row.same_number_users > 0 && (
            <Tag>
              <span data-testid="kyc-same-number">
                {t('sameNumber', { count: row.same_number_users })}
              </span>
            </Tag>
          )}
          {row.earlier_submissions > 0 && (
            <Tag>{t('earlier', { count: row.earlier_submissions })}</Tag>
          )}
        </div>
      </div>
      <div className="divide-y">
        <Row label={t('fields.submitted')}>
          <LocalTime iso={row.created_at} locale={locale} />
        </Row>
        <Row label={t('fields.documentType')}>
          {t(`documentTypes.${row.document_type as DocumentType}`)}
        </Row>
        <Row label={t('fields.fullName')}>
          <bdi>{row.full_name}</bdi>
        </Row>
        <Row label={t('fields.birthDate')}>
          <span dir="ltr">{row.birth_date}</span>
        </Row>
        <Row label={t('fields.country')}>{country}</Row>
        <Row label={t('fields.idNumber')}>
          <span dir="ltr" className="tabular-nums">
            •••• {row.id_number_last4}
          </span>
        </Row>
        {row.reviewed_at && (
          <Row label={t('fields.reviewed')}>
            <LocalTime iso={row.reviewed_at} locale={locale} />
          </Row>
        )}
        {row.review_reason && (
          <Row label={t('fields.reason')}>
            <bdi>{row.review_reason}</bdi>
          </Row>
        )}
        {row.revoked_at && (
          <Row label={t('fields.revoked')}>
            <LocalTime iso={row.revoked_at} locale={locale} />
          </Row>
        )}
        {row.revoke_reason && (
          <Row label={t('fields.revokeReason')}>
            <bdi>{row.revoke_reason}</bdi>
          </Row>
        )}
      </div>
      <section className="flex flex-col gap-3">
        <h3 className="font-semibold">{t('documents.title')}</h3>
        <p className="text-sm text-muted-foreground">{t('documents.hint')}</p>
        {readDocuments(row.documents).map((document) => (
          <DocumentViewer key={document.id} id={document.id} kind={document.kind} />
        ))}
      </section>
      {row.status === 'in_review' && <ReviewForms submissionId={row.id} />}
      {row.status === 'approved' && <RevokeForm submissionId={row.id} />}
    </article>
  );
}
