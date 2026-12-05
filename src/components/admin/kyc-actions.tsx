'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { verifyAppCode } from '@/components/auth/verify-app-code';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import {
  DOCUMENT_LINK_SECONDS,
  isPicture,
  kycAdminErrorKey,
  type KycAdminErrorKey,
} from '@/lib/admin/kyc';
import { isReason } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { AppCodeField, SIX_DIGITS } from './trade-actions';

type Problem = KycAdminErrorKey | 'wrongAppCode' | 'tooMany';
type Outcome =
  { kind: 'done'; key: 'approved' | 'rejected' | 'revoked' } | { kind: 'error'; key: Problem };

/** One decision: its own request id; a fresh code checked first when the database needs one. */
function useKycAction() {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const router = useRouter();

  async function run(
    code: string | null,
    call: (
      requestId: string,
    ) => PromiseLike<{ error: { code?: string; message?: string; hint?: string } | null }>,
    done: 'approved' | 'rejected' | 'revoked',
  ) {
    setBusy(true);
    setOutcome(null);
    if (code !== null) {
      const verified = await verifyAppCode(supabaseBrowser(), code);
      if (verified !== 'ok') {
        setBusy(false);
        setOutcome({ kind: 'error', key: verified === 'too-many' ? 'tooMany' : 'wrongAppCode' });
        return;
      }
    }
    const { error } = await call(requestId);
    setBusy(false);
    if (error) {
      setOutcome({ kind: 'error', key: kycAdminErrorKey(error) });
      return;
    }
    setOutcome({ kind: 'done', key: done });
    setRequestId(crypto.randomUUID());
    router.refresh();
  }

  return { busy, outcome, run };
}

function KycNotice({ outcome }: { outcome: Outcome | null }) {
  const t = useTranslations('admin.kyc');
  if (!outcome) return null;
  if (outcome.kind === 'done') return <Notice title={t(`done.${outcome.key}`)} />;
  return <Notice kind="error" title={t(`errors.${outcome.key}`)} />;
}

function ReasonField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error: boolean;
}) {
  const t = useTranslations('admin.kyc');
  return (
    <TextField
      label={t('reason')}
      hint={t('reasonHint')}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      {...(error && { error: t('errors.reason') })}
    />
  );
}

/**
 * Opening a file: the database records it first, then the link is signed for ten minutes.
 * Pictures show on the page; a PDF opens in its own tab.
 */
export function DocumentViewer({ id, kind }: { id: number; kind: 'front' | 'back' | 'selfie' }) {
  const t = useTranslations('admin.kyc.documents');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState<{ url: string; picture: boolean } | null>(null);

  async function open() {
    setBusy(true);
    setFailed(false);
    const supabase = supabaseBrowser();
    const path = await supabase.rpc('admin_open_kyc_document', { p_document_id: id });
    const signed = path.data
      ? await supabase.storage
          .from('kyc-documents')
          .createSignedUrl(path.data, DOCUMENT_LINK_SECONDS)
      : null;
    setBusy(false);
    if (!path.data || !signed?.data) {
      setFailed(true);
      return;
    }
    setOpened({ url: signed.data.signedUrl, picture: isPicture(path.data) });
  }

  return (
    <div className="flex flex-col gap-2" data-testid="kyc-document" data-kind={kind}>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" busy={busy} onClick={open}>
          {t('open', { kind: t(`kinds.${kind}`) })}
        </Button>
        {opened && (
          <a
            href={opened.url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex min-h-11 items-center underline underline-offset-4"
            data-testid="kyc-document-link"
          >
            {t('newTab')}
          </a>
        )}
      </div>
      {failed && <Notice kind="error" title={t('failed')} />}
      {opened?.picture && (
        // A signed link to a private file, shown as it is: no image optimizer in between.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={opened.url}
          alt={t(`kinds.${kind}`)}
          className="max-h-96 w-auto max-w-full rounded-md border object-contain"
        />
      )}
    </div>
  );
}

/** Approve (fresh code) or reject (a reason the user reads) a submission in review. */
export function ReviewForms({ submissionId }: { submissionId: number }) {
  const t = useTranslations('admin.kyc');
  const action = useKycAction();
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState({ code: false, reason: false });

  async function approve(event: FormEvent) {
    event.preventDefault();
    setProblems({ code: !SIX_DIGITS.test(code), reason: false });
    if (!SIX_DIGITS.test(code)) return;
    await action.run(
      code,
      (requestId) =>
        supabaseBrowser().rpc('review_kyc', {
          p_submission_id: submissionId,
          p_approve: true,
          p_reason: '',
          p_request_id: requestId,
        }),
      'approved',
    );
    setCode('');
  }

  async function reject(event: FormEvent) {
    event.preventDefault();
    setProblems({ code: false, reason: !isReason(reason) });
    if (!isReason(reason)) return;
    await action.run(
      null,
      (requestId) =>
        supabaseBrowser().rpc('review_kyc', {
          p_submission_id: submissionId,
          p_approve: false,
          p_reason: reason.trim(),
          p_request_id: requestId,
        }),
      'rejected',
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <KycNotice outcome={action.outcome} />
      <div className="grid gap-4 md:grid-cols-2">
        <form
          className="flex flex-col gap-3"
          onSubmit={approve}
          noValidate
          data-testid="kyc-approve"
        >
          <h4 className="font-semibold">{t('approve.title')}</h4>
          <p className="text-sm text-muted-foreground">{t('approve.hint')}</p>
          <AppCodeField value={code} onChange={setCode} error={problems.code} />
          <div>
            <Button type="submit" busy={action.busy}>
              {t('approve.button')}
            </Button>
          </div>
        </form>
        <form className="flex flex-col gap-3" onSubmit={reject} noValidate data-testid="kyc-reject">
          <h4 className="font-semibold">{t('reject.title')}</h4>
          <p className="text-sm text-muted-foreground">{t('reject.hint')}</p>
          <ReasonField value={reason} onChange={setReason} error={problems.reason} />
          <div>
            <Button type="submit" variant="secondary" busy={action.busy}>
              {t('reject.button')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Takes back an approval: a fresh code and a reason the user reads. Withdrawals stop. */
export function RevokeForm({ submissionId }: { submissionId: number }) {
  const t = useTranslations('admin.kyc');
  const action = useKycAction();
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState({ code: false, reason: false });

  async function revoke(event: FormEvent) {
    event.preventDefault();
    const found = { code: !SIX_DIGITS.test(code), reason: !isReason(reason) };
    setProblems(found);
    if (found.code || found.reason) return;
    await action.run(
      code,
      (requestId) =>
        supabaseBrowser().rpc('revoke_kyc', {
          p_submission_id: submissionId,
          p_reason: reason.trim(),
          p_request_id: requestId,
        }),
      'revoked',
    );
    setCode('');
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={revoke} noValidate data-testid="kyc-revoke">
      <KycNotice outcome={action.outcome} />
      <h4 className="font-semibold">{t('revoke.title')}</h4>
      <p className="text-sm text-muted-foreground">{t('revoke.hint')}</p>
      <ReasonField value={reason} onChange={setReason} error={problems.reason} />
      <AppCodeField value={code} onChange={setCode} error={problems.code} />
      <div>
        <Button type="submit" variant="secondary" busy={action.busy}>
          {t('revoke.button')}
        </Button>
      </div>
    </form>
  );
}
