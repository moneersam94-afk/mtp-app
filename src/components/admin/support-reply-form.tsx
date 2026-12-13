'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { AttachmentsField, uploadAttachments } from '@/components/support/attachments-field';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { SelectField, TextAreaField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { adminSupportErrorKey, pickLanguage, type AdminSupportErrorKey } from '@/lib/admin/support';
import {
  BODY_MAX,
  checkFiles,
  cleanBody,
  type FileProblem,
  type SupportStatus,
} from '@/lib/support';
import { supabaseBrowser } from '@/lib/supabase/browser';
import type { Database } from '@/types/database';

type Canned = Database['public']['Functions']['admin_list_support_replies']['Returns'][number];
type Outcome =
  { kind: 'done'; key: 'sent' | 'closed' } | { kind: 'error'; key: AdminSupportErrorKey };

/**
 * The team's answer: a canned reply goes into the box in the subscriber's language (or the
 * other one, said so), and can be edited before sending. "Send and close" answers and closes
 * in one step; "Close without a reply" only closes. The subscriber never sees who answered.
 */
export function AdminReplyForm({
  ticketId,
  staffId,
  filesLimit,
  status,
  language,
  replies,
}: {
  ticketId: number;
  staffId: string;
  filesLimit: number;
  status: SupportStatus;
  language: 'ar' | 'en';
  replies: Canned[];
}) {
  const t = useTranslations('admin.support');
  const router = useRouter();
  const [body, setBody] = useState('');
  const [canned, setCanned] = useState('');
  const [cannedMissing, setCannedMissing] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [bodyProblem, setBodyProblem] = useState(false);
  const [fileProblem, setFileProblem] = useState<FileProblem | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState<'send' | 'sendClose' | 'close' | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [inputKey, setInputKey] = useState(0);

  function applyCanned(id: string) {
    setCanned(id);
    const reply = replies.find((row) => String(row.id) === id);
    if (!reply) return;
    const picked = pickLanguage({ ar: reply.body_ar, en: reply.body_en }, language);
    setBody(picked.value);
    setCannedMissing(picked.missing);
    setBodyProblem(false);
  }

  async function send(close: boolean) {
    const cleaned = cleanBody(body);
    const problem = checkFiles(files, filesLimit);
    setBodyProblem(!cleaned);
    setFileProblem(problem);
    setOutcome(null);
    if (!cleaned || problem) return;

    setBusy(close ? 'sendClose' : 'send');
    const folder = files.length > 0 ? await uploadAttachments(staffId, files) : null;
    if (files.length > 0 && !folder) {
      setBusy(null);
      setOutcome({ kind: 'error', key: 'upload' });
      return;
    }
    const { error } = await supabaseBrowser().rpc('admin_reply_support_ticket', {
      p_ticket_id: ticketId,
      p_body: cleaned,
      p_folder: (folder ?? null) as unknown as string,
      p_close: close,
      p_request_id: requestId,
    });
    setBusy(null);
    if (error) {
      setOutcome({ kind: 'error', key: adminSupportErrorKey(error) });
      return;
    }
    setBody('');
    setCanned('');
    setCannedMissing(false);
    setFiles([]);
    setInputKey((key) => key + 1);
    setRequestId(crypto.randomUUID());
    setOutcome({ kind: 'done', key: close ? 'closed' : 'sent' });
    router.refresh();
  }

  async function closeOnly() {
    setOutcome(null);
    setBusy('close');
    const { error } = await supabaseBrowser().rpc('admin_close_support_ticket', {
      p_ticket_id: ticketId,
    });
    setBusy(null);
    if (error) {
      setOutcome({ kind: 'error', key: adminSupportErrorKey(error) });
      return;
    }
    setOutcome({ kind: 'done', key: 'closed' });
    router.refresh();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send(false);
  }

  return (
    <form
      className="flex flex-col gap-4 rounded-xl bg-card p-4"
      onSubmit={submit}
      noValidate
      data-testid="admin-support-reply"
    >
      <h2 className="text-lg font-semibold">{t('reply.title')}</h2>
      {replies.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('reply.noCanned')}</p>
      ) : (
        <SelectField
          label={t('reply.canned')}
          hint={t('reply.cannedHint', { language: t(`ticket.languages.${language}`) })}
          value={canned}
          onChange={(event) => applyCanned(event.target.value)}
          data-testid="admin-support-canned"
        >
          <option value="">{t('reply.cannedPick')}</option>
          {replies.map((reply) => (
            <option key={reply.id} value={reply.id}>
              {pickLanguage({ ar: reply.title_ar, en: reply.title_en }, language).value}
            </option>
          ))}
        </SelectField>
      )}
      {cannedMissing && <Notice title={t('reply.cannedMissing')} />}
      <TextAreaField
        label={t('reply.message')}
        hint={t('reply.messageHint')}
        rows={6}
        maxLength={BODY_MAX}
        value={body}
        dir="auto"
        onChange={(event) => setBody(event.target.value)}
        data-testid="admin-support-body"
        {...(bodyProblem && { error: t('errors.body') })}
      />
      <AttachmentsField
        files={files}
        onChange={setFiles}
        limit={filesLimit}
        label={t('filesField.label')}
        hint={t('filesField.hint', { count: filesLimit, countText: String(filesLimit) })}
        error={fileProblem ? t(`filesField.problems.${fileProblem}`, { count: filesLimit }) : null}
        inputKey={inputKey}
      />
      {outcome?.kind === 'done' && <Notice title={t(`reply.${outcome.key}`)} />}
      {outcome?.kind === 'error' && <Notice kind="error" title={t(`errors.${outcome.key}`)} />}
      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          busy={busy === 'send'}
          disabled={busy !== null}
          data-testid="admin-support-send"
        >
          {t('reply.send')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          busy={busy === 'sendClose'}
          disabled={busy !== null}
          onClick={() => void send(true)}
          data-testid="admin-support-send-close"
        >
          {t('reply.sendClose')}
        </Button>
      </div>
      {status !== 'closed' && (
        <div className="flex flex-col items-start gap-2 border-t border-border pt-4">
          <p className="text-sm text-muted-foreground">{t('reply.closeHint')}</p>
          <Button
            type="button"
            variant="plain"
            busy={busy === 'close'}
            disabled={busy !== null}
            onClick={() => void closeOnly()}
            data-testid="admin-support-close"
          >
            {t('reply.close')}
          </Button>
        </div>
      )}
    </form>
  );
}
