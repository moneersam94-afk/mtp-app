import { ChevronLeft, ChevronRight, CircleCheck, ClipboardCheck, Download } from 'lucide-react';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { FinishLesson } from '@/components/academy/finish-lesson';
import { LessonTaskCard } from '@/components/academy/lesson-task';
import { VideoPlayer } from '@/components/academy/video-player';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { paragraphs, textOf, titleOf, type AcademyLesson } from '@/lib/academy';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

async function loadLesson(id: number) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_academy_lesson', { p_lesson_id: id });
  if (error?.code === 'P0002') notFound();
  return {
    lesson: data as unknown as AcademyLesson | null,
    locked: error?.code === '42501',
    failed: Boolean(error),
  };
}

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/academy/lesson/[id]'>): Promise<Metadata> {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'academy' });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return { title: t('title') };
  const { lesson } = await loadLesson(id);
  return { title: lesson ? titleOf(lesson, locale) : t('title') };
}

// One lesson: the video, the summary, the links, "finished", and the way to the next one.
export default async function Page({ params }: PageProps<'/[locale]/academy/lesson/[id]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'academy' });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const { lesson, locked, failed } = await loadLesson(id);

  if (failed || !lesson) {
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
  const title = titleOf(lesson, locale);
  const summary = paragraphs(textOf(lesson, 'summary', locale));

  return (
    <>
      <Link
        href={`/academy/course/${lesson.course.id}`}
        className="inline-flex min-h-11 items-center self-start underline underline-offset-4"
      >
        {titleOf(lesson.course, locale)}
      </Link>
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground tabular-nums">
          {t('lesson.number', { number: lesson.number, count: lesson.count })}
          {lesson.minutes && ` · ${t('minutes', { minutes: lesson.minutes })}`}
        </p>
        <h1 className="text-2xl font-semibold">{title}</h1>
      </div>

      {/* Only the lesson's own texts reach the browser. */}
      <NextIntlClientProvider
        messages={{ academy: { lesson: (await getMessages({ locale })).academy.lesson } }}
      >
        <VideoPlayer
          lessonId={lesson.id}
          url={lesson.video_url}
          title={title}
          startAt={lesson.completed_at ? 0 : lesson.position_seconds}
          done={Boolean(lesson.completed_at)}
        />
        <FinishLesson lessonId={lesson.id} done={Boolean(lesson.completed_at)} />
      </NextIntlClientProvider>

      {summary.length > 0 && (
        <section aria-labelledby="summary-title" className="flex flex-col gap-3">
          <h2 id="summary-title" className="text-lg font-semibold">
            {t('lesson.summary')}
          </h2>
          <div className="flex flex-col gap-3 rounded-2xl bg-card p-5">
            {summary.map((part, index) => (
              <p key={index} className="whitespace-pre-line">
                {part}
              </p>
            ))}
          </div>
        </section>
      )}

      {lesson.links.length > 0 && (
        <section aria-labelledby="links-title" className="flex flex-col gap-3">
          <h2 id="links-title" className="text-lg font-semibold">
            {t('lesson.links')}
          </h2>
          <ul className="flex flex-col overflow-hidden rounded-2xl bg-card">
            {lesson.links.map((link, index) => (
              <li key={index} className="border-t border-border first:border-t-0">
                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-13 items-center gap-3 px-4 py-3 hover:bg-muted"
                >
                  <Download aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 wrap-anywhere">{titleOf(link, locale)}</span>
                  <span className="sr-only">{t('lesson.newTab')}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <LessonTaskCard locale={locale} lessonId={lesson.id} />

      {[
        { quiz: lesson.unit_quiz, label: t('quiz.unitLabel'), hint: t('quiz.waitingForYou') },
        { quiz: lesson.final, label: t('quiz.finalLabel'), hint: t('quiz.finalHint') },
      ].map(
        ({ quiz, label, hint }) =>
          quiz && (
            <Link
              key={quiz.id}
              href={`/academy/quiz/${quiz.id}`}
              className="flex pressable items-center gap-3 rounded-2xl bg-card p-4"
              data-testid="lesson-quiz"
            >
              {quiz.passed ? (
                <CircleCheck aria-hidden="true" className="size-6 shrink-0 text-profit" />
              ) : (
                <ClipboardCheck aria-hidden="true" className="size-6 shrink-0 text-tint" />
              )}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-semibold">{label}</span>
                <span className="text-sm text-muted-foreground">
                  {quiz.passed ? t('quiz.passedShort') : hint}
                </span>
              </span>
              <ChevronRight
                aria-hidden="true"
                className="size-5 shrink-0 text-muted-foreground rtl:-scale-x-100"
              />
            </Link>
          ),
      )}

      <nav aria-label={t('lesson.nav')} className="flex flex-wrap justify-between gap-3">
        {lesson.previous ? (
          <Link
            href={`/academy/lesson/${lesson.previous}`}
            className={buttonStyles({ variant: 'secondary' })}
          >
            <ChevronLeft aria-hidden="true" className="size-5 shrink-0 rtl:-scale-x-100" />
            {t('lesson.previous')}
          </Link>
        ) : (
          <span />
        )}
        {lesson.next ? (
          <Link href={`/academy/lesson/${lesson.next}`} className={buttonStyles()}>
            {t('lesson.next')}
            <ChevronRight aria-hidden="true" className="size-5 shrink-0 rtl:-scale-x-100" />
          </Link>
        ) : (
          <Link
            href={`/academy/course/${lesson.course.id}`}
            className={buttonStyles({ variant: 'secondary' })}
          >
            {t('lesson.backToCourse')}
          </Link>
        )}
      </nav>
    </>
  );
}
