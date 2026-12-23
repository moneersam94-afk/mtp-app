import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { QuestionForm } from '@/components/admin/question-form';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { titleOf } from '@/lib/academy';
import { loadAdminQuiz } from '@/lib/admin/academy';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/academy/quiz/[id]/question/[qid]'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('academy.title') };
}

// /admin/academy/quiz/<id>/question/new adds a question to the bank; .../question/<qid>
// changes one.
export default async function Page({
  params,
}: PageProps<'/[locale]/admin/academy/quiz/[id]/question/[qid]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.academy' });
  const { id: rawId, qid } = await params;
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const { quiz, failed } = await loadAdminQuiz(id);
  const question = qid === 'new' ? undefined : quiz?.questions.find((q) => String(q.id) === qid);
  if (quiz && qid !== 'new' && !question) notFound();
  const title = quiz?.unit
    ? titleOf(quiz.unit, locale)
    : quiz?.course
      ? titleOf(quiz.course, locale)
      : '';

  return (
    <>
      <Link
        href={`/admin/academy/quiz/${id}`}
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t('quiz.backToQuiz')}
      </Link>
      {title && <p className="text-sm text-muted-foreground">{title}</p>}
      <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">
        {question ? t('question.edit') : t('question.new')}
      </h1>
      {question && question.drawn > 0 && <Notice title={t('question.drawnNote')} />}
      {failed || !quiz ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : (
        <QuestionForm quizId={quiz.id} {...(question && { question })} />
      )}
    </>
  );
}
