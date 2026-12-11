'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { SelectField, TextAreaField, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import {
  questionKinds,
  type AdminQuestion,
  type QuestionKind,
  type QuestionOption,
} from '@/lib/academy';
import { adminErrorKey, type AdminErrorKey } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';
import type { Json } from '@/types/database';

const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;

type Problem = 'text' | 'options' | 'correct';

/**
 * Adds a question to a quiz's bank or changes one. An attempt keeps the question as it was
 * drawn, so a change never alters a result. The database checks every rule again.
 */
export function QuestionForm({ quizId, question }: { quizId: number; question?: AdminQuestion }) {
  const t = useTranslations('admin.academy.question');
  const errorsT = useTranslations('admin.errors');
  const router = useRouter();
  const [requestId] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState<QuestionKind>(question?.kind ?? 'single');
  const [text, setText] = useState({ ar: question?.text_ar ?? '', en: question?.text_en ?? '' });
  const [explanation, setExplanation] = useState({
    ar: question?.explanation_ar ?? '',
    en: question?.explanation_en ?? '',
  });
  const [options, setOptions] = useState<QuestionOption[]>(
    question?.kind === 'single'
      ? question.options
      : [
          { text_ar: '', text_en: '' },
          { text_ar: '', text_en: '' },
        ],
  );
  const [correct, setCorrect] = useState<number | null>(question?.correct ?? null);
  const [problems, setProblems] = useState<Partial<Record<Problem, true>>>({});
  const [error, setError] = useState<{ key: AdminErrorKey; detail?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const setOption = (index: number, field: keyof QuestionOption, value: string) =>
    setOptions((current) =>
      current.map((option, at) => (at === index ? { ...option, [field]: value } : option)),
    );

  function removeOption(index: number) {
    setOptions((current) => current.filter((_, at) => at !== index));
    setCorrect((current) =>
      current === null || current === index ? null : current > index ? current - 1 : current,
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found: Partial<Record<Problem, true>> = {};
    if (text.ar.trim().length < 3 || text.en.trim().length < 3) found.text = true;
    if (
      kind === 'single' &&
      options.some((option) => !option.text_ar.trim() || !option.text_en.trim())
    )
      found.options = true;
    const answers = kind === 'single' ? options.length : 2;
    if (correct === null || correct >= answers) found.correct = true;
    setProblems(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    setError(null);
    const { error: failed } = await supabaseBrowser().rpc('admin_save_academy_question', {
      // A new question has no id; a changed one keeps its quiz.
      p_id: (question?.id ?? null) as number,
      p_quiz_id: quizId,
      p_item: {
        kind,
        text_ar: text.ar.trim(),
        text_en: text.en.trim(),
        options:
          kind === 'single'
            ? options.map((option) => ({
                text_ar: option.text_ar.trim(),
                text_en: option.text_en.trim(),
              }))
            : [],
        correct,
        explanation_ar: explanation.ar.trim(),
        explanation_en: explanation.en.trim(),
      } as Json,
      p_request_id: requestId,
    });
    if (failed) {
      setBusy(false);
      setError({ key: adminErrorKey(failed), ...(failed.message && { detail: failed.message }) });
      return;
    }
    router.push(`/admin/academy/quiz/${quizId}`);
    router.refresh();
  }

  return (
    <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
      {error && (
        <Notice kind="error" title={errorsT(error.key)}>
          {error.key === 'invalid' && error.detail && <bdi dir="ltr">{error.detail}</bdi>}
        </Notice>
      )}

      <SelectField
        label={t('kind')}
        value={kind}
        onChange={(event) => {
          setKind(event.target.value as QuestionKind);
          setCorrect(null);
        }}
      >
        {questionKinds.map((value) => (
          <option key={value} value={value}>
            {t(`kinds.${value}`)}
          </option>
        ))}
      </SelectField>

      <div className="grid gap-4 sm:grid-cols-2">
        <TextAreaField
          label={t('textAr')}
          dir="rtl"
          rows={3}
          maxLength={1000}
          value={text.ar}
          onChange={(event) => setText((current) => ({ ...current, ar: event.target.value }))}
          {...(problems.text && { error: t('textError') })}
        />
        <TextAreaField
          label={t('textEn')}
          dir="ltr"
          rows={3}
          maxLength={1000}
          value={text.en}
          onChange={(event) => setText((current) => ({ ...current, en: event.target.value }))}
          {...(problems.text && { error: t('textError') })}
        />
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="font-semibold">{t('answers')}</legend>
        <p className="text-muted-foreground">
          {kind === 'single' ? t('answersHint') : t('trueFalseHint')}
        </p>
        {problems.options && <Notice kind="error" title={t('optionsError')} />}
        {problems.correct && <Notice kind="error" title={t('correctError')} />}

        {kind === 'true_false' ? (
          <div className="flex flex-wrap gap-2">
            {(['true', 'false'] as const).map((value, index) => (
              <label
                key={value}
                className="flex min-h-11 items-center gap-2 rounded-xl bg-muted/50 px-4"
              >
                <input
                  type="radio"
                  name="correct"
                  className="size-5 accent-tint"
                  checked={correct === index}
                  onChange={() => setCorrect(index)}
                />
                {t(value)}
              </label>
            ))}
          </div>
        ) : (
          <>
            {options.map((option, index) => (
              <div
                key={index}
                className="grid gap-3 rounded-xl bg-muted/50 p-3 sm:grid-cols-2"
                data-testid="question-option"
              >
                <TextField
                  label={t('optionAr', { number: index + 1 })}
                  dir="rtl"
                  maxLength={300}
                  value={option.text_ar}
                  onChange={(event) => setOption(index, 'text_ar', event.target.value)}
                />
                <TextField
                  label={t('optionEn', { number: index + 1 })}
                  dir="ltr"
                  maxLength={300}
                  value={option.text_en}
                  onChange={(event) => setOption(index, 'text_en', event.target.value)}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
                  <label className="flex min-h-11 items-center gap-2">
                    <input
                      type="radio"
                      name="correct"
                      className="size-5 accent-tint"
                      checked={correct === index}
                      onChange={() => setCorrect(index)}
                    />
                    {t('isCorrect')}
                  </label>
                  {options.length > MIN_OPTIONS && (
                    <Button variant="plain" onClick={() => removeOption(index)}>
                      <Trash2 aria-hidden="true" className="size-5 shrink-0" />
                      {t('removeOption')}
                    </Button>
                  )}
                </div>
              </div>
            ))}
            {options.length < MAX_OPTIONS && (
              <Button
                variant="secondary"
                className="self-start"
                onClick={() => setOptions((current) => [...current, { text_ar: '', text_en: '' }])}
              >
                <Plus aria-hidden="true" className="size-5 shrink-0" />
                {t('addOption')}
              </Button>
            )}
          </>
        )}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <TextAreaField
          label={t('explanationAr')}
          hint={t('explanationHint')}
          dir="rtl"
          rows={3}
          maxLength={2000}
          value={explanation.ar}
          onChange={(event) =>
            setExplanation((current) => ({ ...current, ar: event.target.value }))
          }
        />
        <TextAreaField
          label={t('explanationEn')}
          dir="ltr"
          rows={3}
          maxLength={2000}
          value={explanation.en}
          onChange={(event) =>
            setExplanation((current) => ({ ...current, en: event.target.value }))
          }
        />
      </div>

      <Button type="submit" busy={busy} className="self-start">
        {question ? t('save') : t('create')}
      </Button>
    </form>
  );
}
