'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { answersOf, textOf, type QuizQuestion } from '@/lib/academy';
import { supabaseBrowser } from '@/lib/supabase/browser';

/** Starts an attempt; the database draws the questions and the page shows them. */
export function QuizStart({ quizId, again }: { quizId: number; again: boolean }) {
  const t = useTranslations('academy.quiz');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  return (
    <div className="flex flex-col gap-2">
      {failed && <Notice kind="error" title={t('startFailed')} />}
      <Button
        busy={busy}
        className="self-start"
        onClick={async () => {
          setBusy(true);
          setFailed(false);
          const { error } = await supabaseBrowser().rpc('start_academy_quiz', {
            p_quiz_id: quizId,
          });
          setBusy(false);
          if (error) setFailed(true);
          else router.refresh();
        }}
      >
        {again ? t('startAgain') : t('start')}
      </Button>
    </div>
  );
}

const saved = (attemptId: number) => `academy-quiz-${attemptId}`;

/**
 * The questions of an open attempt. Choices are kept in this tab until submitted, so a
 * reload does not lose them; the right answers never reach the browser before submitting.
 */
export function QuizForm({
  attemptId,
  questions,
}: {
  attemptId: number;
  questions: QuizQuestion[];
}) {
  const t = useTranslations('academy.quiz');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [chosen, setChosen] = useState<(number | null)[]>(() => questions.map(() => null));
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const labels = { true: t('true'), false: t('false') };
  const answered = chosen.filter((value) => value !== null).length;

  useEffect(() => {
    try {
      const kept = JSON.parse(sessionStorage.getItem(saved(attemptId)) ?? 'null') as unknown;
      if (Array.isArray(kept) && kept.length === questions.length) {
        // Restores this tab's own choices after a reload.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setChosen(kept.map((value) => (typeof value === 'number' ? value : null)));
      }
    } catch {
      // Nothing kept: start empty.
    }
  }, [attemptId, questions.length]);

  function choose(index: number, answer: number) {
    setChosen((current) => {
      const next = current.map((value, at) => (at === index ? answer : value));
      sessionStorage.setItem(saved(attemptId), JSON.stringify(next));
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (chosen.some((value) => value === null)) return setMissing(true);
    setMissing(false);
    setBusy(true);
    setFailed(false);
    const { error } = await supabaseBrowser().rpc('submit_academy_quiz', {
      p_attempt_id: attemptId,
      p_answers: chosen as number[],
    });
    setBusy(false);
    if (error) return setFailed(true);
    sessionStorage.removeItem(saved(attemptId));
    router.refresh();
  }

  return (
    <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
      <ol className="flex flex-col gap-4">
        {questions.map((question, index) => (
          <li key={question.id}>
            {/* The card wraps the fieldset: a legend sits on a fieldset's own edge. */}
            <div className="rounded-2xl bg-card p-4" data-testid="quiz-question">
              <fieldset>
                <legend className="mb-3 font-semibold whitespace-pre-line">
                  <span className="text-muted-foreground tabular-nums">{index + 1}. </span>
                  {textOf(question, 'text', locale)}
                </legend>
                <div className="flex flex-col gap-2">
                  {answersOf(question, labels, locale).map((answer, at) => (
                    <label
                      key={at}
                      className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl bg-muted/50 px-4 py-2 has-checked:bg-tint/15 has-checked:font-semibold"
                    >
                      <input
                        type="radio"
                        name={`question-${question.id}`}
                        className="size-5 shrink-0 accent-tint"
                        checked={chosen[index] === at}
                        onChange={() => choose(index, at)}
                      />
                      <span className="min-w-0 flex-1">{answer}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </li>
        ))}
      </ol>
      {missing && <Notice kind="error" title={t('answerAll')} />}
      {failed && <Notice kind="error" title={t('submitFailed')} />}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" busy={busy}>
          {t('submit')}
        </Button>
        <span className="text-muted-foreground tabular-nums" aria-live="polite">
          {t('answered', { answered, total: questions.length })}
        </span>
      </div>
    </form>
  );
}
