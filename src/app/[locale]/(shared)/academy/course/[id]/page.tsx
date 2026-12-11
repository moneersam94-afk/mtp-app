import { CircleCheck, Circle, ClipboardCheck, Lock } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { PathLock } from '@/components/academy/path-lock';
import { Notice, Progress } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { textOf, titleOf, type AcademyCourse, type AcademyQuizBrief } from '@/lib/academy';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

/** A quiz as a row of the course: open to take, passed, or closed with its path. */
async function QuizRow({
  locale,
  quiz,
  label,
  open,
}: {
  locale: Locale;
  quiz: AcademyQuizBrief;
  label: string;
  open: boolean;
}) {
  const t = await getTranslations({ locale, namespace: 'academy' });
  const Icon = !open ? Lock : quiz.passed ? CircleCheck : ClipboardCheck;
  const body = (
    <>
      <Icon
        aria-hidden="true"
        className={quiz.passed ? 'size-5 shrink-0 text-profit' : 'size-5 shrink-0 text-tint'}
      />
      <span className="min-w-0 flex-1 font-semibold">
        {label}
        {quiz.passed && <span className="sr-only"> · {t('quiz.passedShort')}</span>}
      </span>
      {quiz.passed && (
        <span className="shrink-0 text-sm text-muted-foreground" aria-hidden="true">
          {t('quiz.passedShort')}
        </span>
      )}
    </>
  );
  return open ? (
    <Link
      href={`/academy/quiz/${quiz.id}`}
      className="flex min-h-13 items-center gap-3 px-4 py-3 hover:bg-muted"
      data-testid="academy-quiz"
    >
      {body}
    </Link>
  ) : (
    <div className="flex min-h-13 items-center gap-3 px-4 py-3 text-muted-foreground">{body}</div>
  );
}

async function loadCourse(id: number) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_academy_course', { p_course_id: id });
  if (error?.code === 'P0002') notFound();
  return { course: data as unknown as AcademyCourse | null, failed: Boolean(error) };
}

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/academy/course/[id]'>): Promise<Metadata> {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'academy' });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return { title: t('title') };
  const { course } = await loadCourse(id);
  return { title: course ? titleOf(course, locale) : t('title') };
}

// A course: its units and lessons, what the caller finished, and what opens it if closed.
export default async function Page({ params }: PageProps<'/[locale]/academy/course/[id]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'academy' });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const { course, failed } = await loadCourse(id);

  if (failed || !course) {
    return (
      <>
        <Link
          href="/academy"
          className="inline-flex min-h-11 items-center underline underline-offset-4"
        >
          {t('back')}
        </Link>
        <Notice kind="error" title={t('error')} />
      </>
    );
  }
  const description = textOf(course, 'description', locale);
  // Lessons are numbered across the whole course.
  const numbers = new Map(
    course.units.flatMap((unit) => unit.lessons).map((lesson, index) => [lesson.id, index + 1]),
  );

  return (
    <>
      <Link
        href="/academy"
        className="inline-flex min-h-11 items-center self-start underline underline-offset-4"
      >
        {t('back')}
      </Link>
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">{titleOf(course.path, locale)}</p>
        <h1 className="text-2xl font-semibold">{titleOf(course, locale)}</h1>
        {description && <p className="text-muted-foreground">{description}</p>}
      </div>
      {course.finished && (
        <p
          className="flex items-center gap-2 font-semibold text-profit"
          data-testid="course-finished"
        >
          <CircleCheck aria-hidden="true" className="size-5 shrink-0" />
          {t('courseFinished')}
        </p>
      )}
      {course.open ? (
        course.lessons > 0 && (
          <Progress
            label={t('courseProgress')}
            value={course.done}
            max={course.lessons}
            text={t('lessonsDone', { done: course.done, total: course.lessons })}
          />
        )
      ) : (
        <PathLock locale={locale} level={course.path.unlock_level} after={course.path.after} />
      )}
      <div className="flex rise-stagger flex-col gap-6">
        {course.units.map((unit) => (
          <section
            key={unit.id}
            aria-labelledby={`unit-${unit.id}`}
            className="flex flex-col gap-2"
          >
            <h2 id={`unit-${unit.id}`} className="font-semibold">
              {titleOf(unit, locale)}
            </h2>
            <ol className="flex flex-col overflow-hidden rounded-2xl bg-card">
              {unit.lessons.map((lesson) => {
                const Icon = !course.open ? Lock : lesson.done ? CircleCheck : Circle;
                const body = (
                  <>
                    <Icon
                      aria-hidden="true"
                      className={
                        lesson.done
                          ? 'size-5 shrink-0 text-profit'
                          : 'size-5 shrink-0 text-muted-foreground'
                      }
                    />
                    <span className="min-w-0 flex-1">
                      <span className="text-muted-foreground tabular-nums">
                        {numbers.get(lesson.id)}.{' '}
                      </span>
                      {titleOf(lesson, locale)}
                      {lesson.done && <span className="sr-only"> · {t('done')}</span>}
                    </span>
                    {lesson.minutes && (
                      <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                        {t('minutes', { minutes: lesson.minutes })}
                      </span>
                    )}
                  </>
                );
                return (
                  <li key={lesson.id} className="border-t border-border first:border-t-0">
                    {course.open ? (
                      <Link
                        href={`/academy/lesson/${lesson.id}`}
                        className="flex min-h-13 items-center gap-3 px-4 py-3 hover:bg-muted"
                        data-testid="academy-lesson"
                      >
                        {body}
                      </Link>
                    ) : (
                      <div className="flex min-h-13 items-center gap-3 px-4 py-3 text-muted-foreground">
                        {body}
                      </div>
                    )}
                  </li>
                );
              })}
              {unit.quiz && (
                <li className="border-t border-border">
                  <QuizRow
                    locale={locale}
                    quiz={unit.quiz}
                    label={t('quiz.unitLabel')}
                    open={course.open}
                  />
                </li>
              )}
            </ol>
          </section>
        ))}
        {course.final && (
          <section aria-labelledby="course-final" className="flex flex-col gap-2">
            <h2 id="course-final" className="font-semibold">
              {t('quiz.finalLabel')}
            </h2>
            <div className="overflow-hidden rounded-2xl bg-card">
              <QuizRow
                locale={locale}
                quiz={course.final}
                label={t('quiz.finalRow')}
                open={course.open}
              />
            </div>
          </section>
        )}
      </div>
    </>
  );
}
