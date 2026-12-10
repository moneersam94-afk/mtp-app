import { CircleCheck, CircleX } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import type { Locale } from '@/i18n/routing';
import { answersOf, textOf, type QuizResult } from '@/lib/academy';

/**
 * A submitted attempt, question by question: the subscriber's answer and whether it was
 * right. A passed attempt also shows the right answer and why.
 */
export async function QuizReview({ locale, result }: { locale: Locale; result: QuizResult }) {
  const t = await getTranslations({ locale, namespace: 'academy.quiz' });
  const labels = { true: t('true'), false: t('false') };
  return (
    <ol className="flex flex-col gap-3">
      {result.questions.map((question, index) => {
        const answers = answersOf(question, labels, locale);
        const explanation = textOf(question, 'explanation', locale);
        const Icon = question.right ? CircleCheck : CircleX;
        return (
          <li
            key={question.id}
            className="flex flex-col gap-2 rounded-2xl bg-card p-4"
            data-testid="quiz-review"
          >
            <p className="flex items-start gap-2 font-semibold">
              <Icon
                aria-hidden="true"
                className={
                  question.right ? 'size-5 shrink-0 text-profit' : 'size-5 shrink-0 text-loss'
                }
              />
              <span className="min-w-0 flex-1 whitespace-pre-line">
                <span className="text-muted-foreground tabular-nums">{index + 1}. </span>
                {textOf(question, 'text', locale)}
              </span>
            </p>
            <p className="text-muted-foreground">
              {t(question.right ? 'yourAnswerRight' : 'yourAnswerWrong', {
                answer: answers[question.chosen] ?? '',
              })}
            </p>
            {question.correct !== undefined && !question.right && (
              <p>{t('rightAnswer', { answer: answers[question.correct] ?? '' })}</p>
            )}
            {question.correct !== undefined && explanation && (
              <p className="rounded-xl bg-muted/50 p-3 text-sm whitespace-pre-line">
                {explanation}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
