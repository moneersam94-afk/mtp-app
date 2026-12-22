import { Award, BookOpen, ChevronRight, CircleCheck, GraduationCap } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { MonthlyBoard } from '@/components/boards/monthly-board';
import { PathLock } from '@/components/academy/path-lock';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { EmptyState, Notice, Progress } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { textOf, titleOf, type Academy } from '@/lib/academy';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

export const generateMetadata = screenMetadata('academy');

// The published paths in order, each with its courses and the caller's progress
// (get_academy). A closed path still shows its courses, and says what opens it.
export default async function Page({ params, searchParams }: PageProps<'/[locale]/academy'>) {
  const locale = await readLocale(params);
  // The academy champions of this month, or of the last one (redesign step 9c-2).
  const lastMonth = (await searchParams).champions === 'last';
  const t = await getTranslations({ locale, namespace: 'academy' });
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_academy');
  const academy = (data ?? { level: 'bronze', paths: [] }) as unknown as Academy;

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('lead')}</p>
      </div>
      {error ? (
        <Notice kind="error" title={t('error')} />
      ) : academy.paths.length === 0 ? (
        <EmptyState icon={GraduationCap} title={t('emptyTitle')} text={t('emptyText')} />
      ) : (
        <div className="flex rise-stagger flex-col gap-8">
          {academy.paths.map((path) => {
            const lessons = path.courses.reduce((sum, course) => sum + course.lessons, 0);
            const done = path.courses.reduce((sum, course) => sum + course.done, 0);
            const description = textOf(path, 'description', locale);
            return (
              <section
                key={path.id}
                aria-labelledby={`path-${path.id}`}
                className="flex flex-col gap-3"
                data-testid="academy-path"
              >
                <div className="flex flex-col gap-1">
                  <h2 id={`path-${path.id}`} className="font-display text-lg font-semibold">
                    {titleOf(path, locale)}
                  </h2>
                  {description && <p className="text-muted-foreground">{description}</p>}
                </div>
                {path.open ? (
                  lessons > 0 && (
                    <Progress
                      label={t('pathProgress')}
                      value={done}
                      max={lessons}
                      text={t('lessonsDone', { done, total: lessons })}
                    />
                  )
                ) : (
                  <PathLock locale={locale} level={path.unlock_level} after={path.after} />
                )}
                {path.finished && (
                  <Link
                    href="/academy/certificates"
                    className="flex pressable items-center gap-3 rounded-2xl bg-card p-4"
                    data-testid="academy-certificate-link"
                  >
                    <Award aria-hidden="true" className="size-6 shrink-0 text-gold" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="font-semibold">{t('pathFinished')}</span>
                      <span className="text-sm text-muted-foreground">{t('certificates.get')}</span>
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="size-5 shrink-0 text-muted-foreground rtl:-scale-x-100"
                    />
                  </Link>
                )}
                <ul className="flex flex-col gap-3">
                  {path.courses.map((course) => {
                    const about = textOf(course, 'description', locale);
                    const CourseIcon = course.finished ? CircleCheck : BookOpen;
                    return (
                      <li key={course.id}>
                        <Link
                          href={`/academy/course/${course.id}`}
                          className="flex pressable items-center gap-3 rounded-2xl bg-card p-4"
                          data-testid="academy-course"
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              'inline-flex size-11 shrink-0 items-center justify-center rounded-xl',
                              course.finished ? 'bg-profit/15 text-profit' : 'bg-tint/15 text-tint',
                            )}
                          >
                            <CourseIcon className="size-5" />
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col gap-1">
                            <span className="font-semibold">{titleOf(course, locale)}</span>
                            {about && (
                              <span className="line-clamp-2 text-sm text-muted-foreground">
                                {about}
                              </span>
                            )}
                            {course.finished && (
                              <span className="flex items-center gap-1 text-sm font-semibold text-profit">
                                <CircleCheck aria-hidden="true" className="size-4 shrink-0" />
                                {t('courseFinished')}
                              </span>
                            )}
                            <span className="text-sm text-muted-foreground tabular-nums">
                              {t('courseMeta', {
                                done: course.done,
                                total: course.lessons,
                                minutes: course.minutes,
                              })}
                            </span>
                          </span>
                          <ChevronRight
                            aria-hidden="true"
                            className="size-5 shrink-0 text-muted-foreground rtl:-scale-x-100"
                          />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      <MonthlyBoard locale={locale} kind="academy" previous={lastMonth} href="/academy" />
    </>
  );
}
