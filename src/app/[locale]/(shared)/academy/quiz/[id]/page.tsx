import { CircleCheck } from 'lucide-react';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { QuizForm, QuizStart } from '@/components/academy/quiz';
import { QuizReview } from '@/components/academy/quiz-review';
import { Notice } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { titleOf, type AcademyQuiz } from '@/lib/academy';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

async function loadQuiz(id: number) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_academy_quiz', { p_quiz_id: id });
  if (error?.code === 'P0002') notFound();
  return {
    quiz: data as unknown as AcademyQuiz | null,
    locked: error?.code === '42501',
    failed: Boolean(error),
  };
}

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/academy/quiz/[id]'>): Promise<Metadata> {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'academy' });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return { title: t('title') };
  const { quiz } = await loadQuiz(id);
  return { title: quiz ? t('quiz.metaTitle', { title: titleOf(quiz, locale) }) : t('title') };
}

// A unit's quiz or a course's final: start it, answer it, and see how it went. The database
// draws the questions and grades them.
export default async function Page({ params }: PageProps<'/[locale]/academy/quiz/[id]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'academy' });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const { quiz, locked, failed } = await loadQuiz(id);

  if (failed || !quiz) {
    return (
      <>
        <Link
          href="/academy"
          className="inline-flex min-h-11 items-center self-start underline underline-offset-4"
        >
          {t('back')}
        </Link>
        <Notice kind="error" title={locked ? t('locked.lesson') : t('error')} />
      </>
    );
  }

  const result = quiz.result;
  const messages = await getMessages({ locale });

  return (
    <>
      <Link
        href={`/academy/course/${quiz.course.id}`}
        className="inline-flex min-h-11 items-center self-start underline underline-offset-4"
      >
        {titleOf(quiz.course, locale)}
      </Link>
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">
          {quiz.kind === 'unit' ? t('quiz.unitLabel') : t('quiz.finalLabel')}
        </p>
        <h1 className="text-2xl font-semibold">{titleOf(quiz, locale)}</h1>
        <p className="text-muted-foreground tabular-nums">
          {t('quiz.meta', { count: quiz.question_count, percent: quiz.pass_percent })}
        </p>
      </div>

      {quiz.state === 'passed' && result && (
        <p
          role="status"
          className="flex items-center gap-3 rounded-xl bg-card p-4 font-semibold"
          data-testid="quiz-passed"
        >
          <CircleCheck aria-hidden="true" className="size-6 shrink-0 text-profit" />
          {t('quiz.passed', { correct: result.correct_count, total: result.total })}
        </p>
      )}
      {quiz.state === 'waiting' && result && (
        <Notice title={t('quiz.failed', { correct: result.correct_count, total: result.total })}>
          {t('quiz.needed', { percent: result.pass_percent })}{' '}
          {quiz.retry_at && (
            <>
              {t('quiz.retryAt')} <LocalTime iso={quiz.retry_at} locale={locale} />
            </>
          )}
        </Notice>
      )}
      {quiz.state === 'unavailable' && <Notice kind="error" title={t('quiz.unavailable')} />}

      <NextIntlClientProvider messages={{ academy: { quiz: messages.academy.quiz } }}>
        {quiz.state === 'ready' && (
          <div className="flex flex-col gap-3 rounded-2xl bg-card p-5">
            <p>{t('quiz.intro', { count: quiz.question_count, percent: quiz.pass_percent })}</p>
            {result && (
              <p className="text-muted-foreground tabular-nums">
                {t('quiz.lastResult', { correct: result.correct_count, total: result.total })}
              </p>
            )}
            <QuizStart quizId={quiz.id} again={Boolean(result)} />
          </div>
        )}
        {quiz.state === 'open' && quiz.attempt && (
          <QuizForm attemptId={quiz.attempt.id} questions={quiz.attempt.questions} />
        )}
      </NextIntlClientProvider>

      {result && quiz.state !== 'ready' && (
        <section aria-labelledby="review-title" className="flex flex-col gap-3">
          <h2 id="review-title" className="text-lg font-semibold">
            {t('quiz.review')}
          </h2>
          {quiz.state !== 'passed' && (
            <p className="text-muted-foreground">{t('quiz.reviewHidden')}</p>
          )}
          <QuizReview locale={locale} result={result} />
        </section>
      )}

      {quiz.state === 'passed' && (
        <Link
          href={`/academy/course/${quiz.course.id}`}
          className="inline-flex min-h-11 items-center self-start font-semibold text-primary underline-offset-4 hover:underline"
        >
          {t('quiz.backToCourse')}
        </Link>
      )}
    </>
  );
}
