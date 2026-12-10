'use client';

import { Archive, ArchiveRestore, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { bankIsEnough, publishState } from '@/lib/academy';
import { adminErrorKey, localInputToIso, type AdminErrorKey } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { OutcomeNotice, useAction } from './trade-actions';

/**
 * Creates a quiz for a unit or a course, or changes how many questions one attempt draws.
 * A published quiz keeps a bank of at least twice that; the database refuses otherwise.
 */
export function QuizSettingsForm({
  quizId,
  unitId,
  courseId,
  questionCount,
  published,
  bank,
}: {
  quizId?: number;
  unitId?: number;
  courseId?: number;
  questionCount: number;
  published: boolean;
  bank: number;
}) {
  const t = useTranslations('admin.academy.quiz');
  const errorsT = useTranslations('admin.errors');
  const router = useRouter();
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [count, setCount] = useState(String(questionCount));
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<AdminErrorKey | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = Number(count);
    const valid = /^[0-9]{1,2}$/.test(count) && value >= 1 && value <= 50;
    if (!valid) return setProblem(t('countError'));
    if (published && !bankIsEnough(bank, value))
      return setProblem(t('countBank', { needed: 2 * value, bank }));
    setProblem(null);
    setBusy(true);
    setError(null);
    setSaved(false);
    const { data, error: failed } = await supabaseBrowser().rpc('admin_save_academy_quiz', {
      // A new quiz has no id and names its unit or course; a changed one keeps them.
      p_id: (quizId ?? null) as number,
      p_unit_id: (quizId ? null : (unitId ?? null)) as number,
      p_course_id: (quizId ? null : (courseId ?? null)) as number,
      p_question_count: value,
      p_request_id: requestId,
    });
    setBusy(false);
    if (failed) return setError(adminErrorKey(failed));
    setRequestId(crypto.randomUUID());
    if (!quizId) {
      router.push(`/admin/academy/quiz/${data}`);
      return;
    }
    setSaved(true);
    router.refresh();
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
      {error && <Notice kind="error" title={errorsT(error)} />}
      {saved && <Notice title={t('saved')} />}
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          label={t('count')}
          hint={t('countHint')}
          dir="ltr"
          inputMode="numeric"
          maxLength={2}
          value={count}
          onChange={(event) => setCount(event.target.value)}
          {...(problem && { error: problem })}
        />
        <Button type="submit" busy={busy}>
          {quizId ? t('save') : t('create')}
        </Button>
      </div>
    </form>
  );
}

/** Publish now or later, back to draft, or delete while nobody tried it. */
export function QuizActions({
  id,
  publishedAt,
  canPublish,
  tried,
}: {
  id: number;
  publishedAt: string | null;
  /** The bank holds twice the questions an attempt draws. */
  canPublish: boolean;
  tried: boolean;
}) {
  const t = useTranslations('admin.academy.actions');
  const quizT = useTranslations('admin.academy.quiz');
  const router = useRouter();
  const action = useAction();
  const [scheduling, setScheduling] = useState(false);
  const [when, setWhen] = useState('');
  const [whenError, setWhenError] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const state = publishState(publishedAt);

  function call(name: 'publish' | 'unpublish' | 'delete', at: string | null = null) {
    return action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_academy_quiz_action', {
          p_kind: 'quiz',
          p_id: id,
          p_action: name,
          // Null publishes now.
          p_publish_at: at as string,
          p_request_id: requestId,
        }),
      () => t(`done.${name}`),
    );
  }

  async function schedule() {
    const iso = localInputToIso(when);
    const valid = iso !== null && new Date(iso).getTime() > Date.now();
    setWhenError(!valid);
    if (!valid) return;
    if (await call('publish', iso)) setScheduling(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <OutcomeNotice outcome={action.outcome} />
      {state === 'draft' && !canPublish && (
        <p className="text-muted-foreground">{quizT('needBank')}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {state !== 'published' && (
          <Button
            variant="secondary"
            busy={action.busy}
            disabled={!canPublish}
            onClick={() => call('publish')}
          >
            {t('publishNow')}
          </Button>
        )}
        {state === 'draft' && !scheduling && (
          <Button variant="plain" disabled={!canPublish} onClick={() => setScheduling(true)}>
            {t('schedule')}
          </Button>
        )}
        {state !== 'draft' && (
          <Button variant="secondary" busy={action.busy} onClick={() => call('unpublish')}>
            {t('unpublish')}
          </Button>
        )}
        {!tried &&
          (confirmDelete ? (
            <Button
              variant="destructive"
              busy={action.busy}
              onClick={async () => {
                if (await call('delete')) router.push('/admin/academy');
              }}
            >
              {t('confirmDelete')}
            </Button>
          ) : (
            <Button variant="plain" onClick={() => setConfirmDelete(true)}>
              <Trash2 aria-hidden="true" className="size-5 shrink-0" />
              {quizT('delete')}
            </Button>
          ))}
      </div>
      {scheduling && (
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            type="datetime-local"
            label={t('when')}
            value={when}
            onChange={(event) => setWhen(event.target.value)}
            {...(whenError && { error: t('whenError') })}
          />
          <Button busy={action.busy} onClick={schedule}>
            {t('confirmSchedule')}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Retire a question (it stays in the attempts that drew it), bring it back, or delete it
 * while no attempt drew it.
 */
export function QuestionActions({
  id,
  retired,
  canRetire,
  drawn,
}: {
  id: number;
  retired: boolean;
  /** Retiring it still leaves a published quiz enough questions. */
  canRetire: boolean;
  drawn: boolean;
}) {
  const t = useTranslations('admin.academy.quiz');
  const actionsT = useTranslations('admin.academy.actions');
  const action = useAction();
  const [confirmDelete, setConfirmDelete] = useState(false);

  function call(name: 'retire' | 'restore' | 'delete') {
    return action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_academy_quiz_action', {
          p_kind: 'question',
          p_id: id,
          p_action: name,
          p_publish_at: null as unknown as string,
          p_request_id: requestId,
        }),
      () => t(`done.${name}`),
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <OutcomeNotice outcome={action.outcome} />
      <div className="flex flex-wrap items-center gap-2">
        {retired ? (
          <Button variant="secondary" busy={action.busy} onClick={() => call('restore')}>
            <ArchiveRestore aria-hidden="true" className="size-5 shrink-0" />
            {t('restore')}
          </Button>
        ) : (
          <Button
            variant="secondary"
            busy={action.busy}
            disabled={!canRetire}
            onClick={() => call('retire')}
          >
            <Archive aria-hidden="true" className="size-5 shrink-0" />
            {t('retire')}
          </Button>
        )}
        {!drawn &&
          (retired || canRetire) &&
          (confirmDelete ? (
            <Button variant="destructive" busy={action.busy} onClick={() => call('delete')}>
              {actionsT('confirmDelete')}
            </Button>
          ) : (
            <Button variant="plain" onClick={() => setConfirmDelete(true)}>
              <Trash2 aria-hidden="true" className="size-5 shrink-0" />
              {actionsT('delete')}
            </Button>
          ))}
      </div>
    </div>
  );
}
