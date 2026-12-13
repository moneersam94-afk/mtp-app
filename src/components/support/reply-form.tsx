'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { TextAreaField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import {
  BODY_MAX,
  checkFiles,
  cleanBody,
  supportErrorKey,
  type FileProblem,
  type SupportErrorKey,
  type SupportStatus,
} from '@/lib/support';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { AttachmentsField, uploadAttachments } from './attachments-field';

/**
 * The account's answer on its own ticket, with files, and the way to close it. Writing on
 * a closed ticket opens it again: the database does that in the same step.
 */
export function ReplyForm({
  ticketId,
  userId,
  filesLimit,
  status,
}: {
  ticketId: number;
  userId: string;
  filesLimit: number;
  status: SupportStatus;
}) {
  const t = useTranslations('support.ticket');
  const te = useTranslations('support.errors');
  const tf = useTranslations('support.files');
  const router = useRouter();
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [bodyProblem, setBodyProblem] = useState(false);
  const [fileProblem, setFileProblem] = useState<FileProblem | null>(null);
  const [refused, setRefused] = useState<SupportErrorKey | null>(null);
  const [busy, setBusy] = useState<'send' | 'close' | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [inputKey, setInputKey] = useState(0);

  async function send(event: FormEvent) {
    event.preventDefault();
    const cleaned = cleanBody(body);
    const problem = checkFiles(files, filesLimit);
    setBodyProblem(!cleaned);
    setFileProblem(problem);
    setRefused(null);
    if (!cleaned || problem) return;

    setBusy('send');
    const folder = files.length > 0 ? await uploadAttachments(userId, files) : null;
    if (files.length > 0 && !folder) {
      setBusy(null);
      setRefused('upload');
      return;
    }
    const { error } = await supabaseBrowser().rpc('reply_my_support_ticket', {
      p_ticket_id: ticketId,
      p_body: cleaned,
      p_folder: (folder ?? null) as unknown as string,
      p_request_id: requestId,
    });
    setBusy(null);
    if (error) {
      setRefused(supportErrorKey(error));
      return;
    }
    setBody('');
    setFiles([]);
    setInputKey((key) => key + 1);
    setRequestId(crypto.randomUUID());
    router.refresh();
  }

  async function close() {
    setRefused(null);
    setBusy('close');
    const { error } = await supabaseBrowser().rpc('close_my_support_ticket', {
      p_ticket_id: ticketId,
    });
    setBusy(null);
    if (error) {
      setRefused(supportErrorKey(error));
      return;
    }
    router.refresh();
  }

  return (
    <form
      className="flex flex-col gap-4 rounded-2xl bg-card p-5"
      onSubmit={send}
      noValidate
      data-testid="support-reply"
    >
      <h2 className="text-lg font-semibold">{t('reply')}</h2>
      {status === 'closed' && <p className="text-sm text-muted-foreground">{t('reopens')}</p>}
      <TextAreaField
        label={t('message')}
        rows={4}
        maxLength={BODY_MAX}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        data-testid="support-reply-body"
        {...(bodyProblem && { error: te('body') })}
      />
      <AttachmentsField
        files={files}
        onChange={setFiles}
        limit={filesLimit}
        label={tf('label')}
        hint={tf('hint', { count: filesLimit, countText: String(filesLimit) })}
        error={fileProblem ? tf(`problems.${fileProblem}`, { count: filesLimit }) : null}
        inputKey={inputKey}
      />
      {refused && <Notice kind="error" title={te(refused)} />}
      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          busy={busy === 'send'}
          disabled={busy !== null}
          data-testid="support-reply-send"
        >
          {t('send')}
        </Button>
        {status !== 'closed' && (
          <Button
            type="button"
            variant="secondary"
            busy={busy === 'close'}
            disabled={busy !== null}
            onClick={close}
            data-testid="support-close"
          >
            {t('close')}
          </Button>
        )}
      </div>
    </form>
  );
}
