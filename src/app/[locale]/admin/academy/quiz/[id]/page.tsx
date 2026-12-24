import { CircleCheck, Pencil } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { QuestionActions, QuizActions, QuizSettingsForm } from '@/components/admin/academy-quiz';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import {
  answersOf,
  bankIsEnough,
  defaultQuestionCount,
  publishState,
  textOf,
  titleOf,
} from '@/lib/academy';
import { findQuizParent, loadAcademyTree, loadAdminQuiz } from '@/lib/admin/academy';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/academy/quiz/[id]'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('academy.title') };
}

function positiveId(value: unknown): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// /admin/academy/quiz/new?unit=<id> or ?course=<id> creates a quiz; /admin/academy/quiz/<id>
// shows its settings, its bank and how subscribers did.
export default async function Page({
  params,
  searchParams,
}: PageProps<'/[locale]/admin/academy/quiz/[id]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.academy' });
  const { id: rawId } = await params;
  const back = (
    <Link
      href="/admin/academy"
      className="inline-flex min-h-11 items-center underline underline-offset-4"
    >
      {t('back')}
    </Link>
  );

  if (rawId === 'new') {
    const query = await searchParams;
    const { paths, failed } = await loadAcademyTree();
    const parent = failed
      ? null
      : findQuizParent(paths, positiveId(query.unit), positiveId(query.course));
    if (!failed && !parent) notFound();
    return (
      <>
        {back}
        {parent && (
          <p className="text-sm text-muted-foreground">
            {[...parent.trail, parent.item].map((item) => titleOf(item, locale)).join(' › ')}
          </p>
        )}
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">
          {parent?.kind === 'course' ? t('quiz.newFinal') : t('quiz.newUnit')}
        </h1>
        {failed || !parent ? (
          <Notice kind="error" title={t('loadFailed')} />
        ) : parent.quiz ? (
          <Notice title={t('quiz.exists')}>
            <Link
              href={`/admin/academy/quiz/${parent.quiz.id}`}
              className="font-semibold underline underline-offset-4"
            >
              {t('quiz.manage')}
            </Link>
          </Notice>
        ) : (
          <>
            <p className="text-muted-foreground">{t('quiz.lead')}</p>
            <QuizSettingsForm
              {...(parent.kind === 'unit'
                ? { unitId: parent.item.id }
                : { courseId: parent.item.id })}
              questionCount={defaultQuestionCount[parent.kind]}
              published={false}
              bank={0}
            />
          </>
        )}
      </>
    );
  }

  const id = positiveId(rawId);
  if (!id) notFound();
  const { quiz, failed } = await loadAdminQuiz(id);
  if (failed || !quiz) {
    return (
      <>
        {back}
        <Notice kind="error" title={t('loadFailed')} />
      </>
    );
  }

  const state = publishState(quiz.published_at);
  const published = state !== 'draft';
  const title = quiz.unit
    ? titleOf(quiz.unit, locale)
    : quiz.course
      ? titleOf(quiz.course, locale)
      : '';
  const labels = { true: t('question.true'), false: t('question.false') };
  const canRetire = !published || bankIsEnough(quiz.bank - 1, quiz.question_count);

  return (
    <>
      {back}
      {quiz.unit && quiz.course && (
        <p className="text-sm text-muted-foreground">{titleOf(quiz.course, locale)}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">
          {quiz.unit ? t('quiz.unitTitle', { title }) : t('quiz.finalTitle', { title })}
        </h1>
        <Tag>
          {t(`states.${state}`)}
          {state === 'scheduled' && quiz.published_at && (
            <>
              {' · '}
              <LocalTime iso={quiz.published_at} locale={locale} />
            </>
          )}
        </Tag>
      </div>
      <p className="text-muted-foreground tabular-nums">
        {t('quiz.results', { attempts: quiz.attempts, passes: quiz.passes })}
      </p>

      <section
        aria-labelledby="quiz-settings"
        className="flex flex-col gap-4 rounded-xl bg-card p-4"
      >
        <h2 id="quiz-settings" className="font-semibold">
          {t('quiz.settings')}
        </h2>
        <QuizSettingsForm
          quizId={quiz.id}
          questionCount={quiz.question_count}
          published={published}
          bank={quiz.bank}
        />
        <QuizActions
          id={quiz.id}
          publishedAt={quiz.published_at}
          canPublish={bankIsEnough(quiz.bank, quiz.question_count)}
          tried={quiz.attempts > 0}
        />
      </section>

      <section aria-labelledby="quiz-bank" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="quiz-bank" className="text-lg font-semibold">
            {t('quiz.bank')}
          </h2>
          <Link href={`/admin/academy/quiz/${quiz.id}/question/new`} className={buttonStyles()}>
            {t('quiz.addQuestion')}
          </Link>
        </div>
        <p className="text-muted-foreground tabular-nums">
          {t('quiz.bankCount', { bank: quiz.bank, needed: 2 * quiz.question_count })}
        </p>
        {quiz.questions.length === 0 ? (
          <Notice title={t('quiz.empty')} />
        ) : (
          <ol className="flex flex-col gap-3">
            {quiz.questions.map((question, index) => {
              const explanation = textOf(question, 'explanation', locale);
              return (
                <li
                  key={question.id}
                  className="flex flex-col gap-3 rounded-xl bg-card p-4"
                  data-testid="bank-question"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-muted-foreground tabular-nums">{index + 1}.</span>
                    <Tag>{t(`question.kinds.${question.kind}`)}</Tag>
                    {question.retired_at && <Tag>{t('quiz.retired')}</Tag>}
                  </div>
                  <p className="font-semibold whitespace-pre-line">
                    {textOf(question, 'text', locale)}
                  </p>
                  <ul className="flex flex-col gap-1">
                    {answersOf(question, labels, locale).map((answer, at) => (
                      <li key={at} className="flex items-start gap-2">
                        {at === question.correct ? (
                          <CircleCheck
                            aria-hidden="true"
                            className="mt-0.5 size-5 shrink-0 text-profit"
                          />
                        ) : (
                          <span aria-hidden="true" className="size-5 shrink-0" />
                        )}
                        <span className={at === question.correct ? 'font-semibold' : undefined}>
                          {answer}
                          {at === question.correct && (
                            <span className="sr-only"> · {t('question.isCorrect')}</span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {explanation && (
                    <p className="text-sm whitespace-pre-line text-muted-foreground">
                      {explanation}
                    </p>
                  )}
                  <p className="text-sm text-muted-foreground tabular-nums">
                    {t('quiz.questionStats', { drawn: question.drawn, wrong: question.wrong })}
                  </p>
                  <div className="flex flex-wrap items-start gap-2">
                    <Link
                      href={`/admin/academy/quiz/${quiz.id}/question/${question.id}`}
                      className={buttonStyles({ variant: 'plain' })}
                    >
                      <Pencil aria-hidden="true" className="size-5 shrink-0" />
                      {t('quiz.edit')}
                    </Link>
                    <QuestionActions
                      id={question.id}
                      retired={Boolean(question.retired_at)}
                      canRetire={canRetire}
                      drawn={question.drawn > 0}
                    />
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </>
  );
}
