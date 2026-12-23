import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { AcademyItemActions } from '@/components/admin/academy-actions';
import { buttonStyles } from '@/components/ui/button-styles';
import { Notice, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import {
  publishState,
  titleOf,
  type AcademyKind,
  type AdminQuizBrief,
  type UnlockLevel,
} from '@/lib/academy';
import { loadAcademyTree } from '@/lib/admin/academy';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/academy'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('academy.title') };
}

type RowProps = {
  locale: Locale;
  kind: AcademyKind;
  id: number;
  title: string;
  publishedAt?: string | null;
  first: boolean;
  last: boolean;
  empty: boolean;
  details?: ReactNode;
  add?: { href: string; label: string };
  children?: ReactNode;
};

/** A unit's quiz or a course's final, as a line under it, or the link that adds one. */
async function QuizLine({
  locale,
  quiz,
  kind,
  parentId,
}: {
  locale: Locale;
  quiz: AdminQuizBrief | null;
  kind: 'unit' | 'course';
  parentId: number;
}) {
  const t = await getTranslations({ locale, namespace: 'admin.academy' });
  const link =
    'inline-flex min-h-11 items-center self-start font-semibold text-primary underline-offset-4 hover:underline';
  if (!quiz) {
    return (
      <Link href={`/admin/academy/quiz/new?${kind}=${parentId}`} className={link}>
        + {kind === 'unit' ? t('quiz.addUnit') : t('quiz.addFinal')}
      </Link>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="academy-quiz">
      <Link href={`/admin/academy/quiz/${quiz.id}`} className={link}>
        {kind === 'unit' ? t('quiz.unitLabel') : t('quiz.finalLabel')}
      </Link>
      <Tag>{t(`states.${publishState(quiz.published_at)}`)}</Tag>
      <span className="text-sm text-muted-foreground tabular-nums">
        {t('quiz.brief', { count: quiz.question_count, bank: quiz.bank })}
      </span>
    </div>
  );
}

async function Row({
  locale,
  kind,
  id,
  title,
  publishedAt,
  first,
  last,
  empty,
  details,
  add,
  children,
}: RowProps) {
  const t = await getTranslations({ locale, namespace: 'admin.academy' });
  const state = kind === 'unit' ? null : publishState(publishedAt);
  return (
    <li className="flex flex-col gap-3" data-testid={`academy-${kind}`}>
      <div className="flex flex-col gap-2 rounded-xl bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{t(`kinds.${kind}`)}</span>
          <Link
            href={`/admin/academy/${kind}/${id}`}
            className="inline-flex min-h-11 items-center font-semibold underline-offset-4 hover:underline"
          >
            {title}
          </Link>
          {state && (
            <Tag>
              {t(`states.${state}`)}
              {state === 'scheduled' && publishedAt && (
                <>
                  {' · '}
                  <LocalTime iso={publishedAt} locale={locale} />
                </>
              )}
            </Tag>
          )}
        </div>
        {details}
        <AcademyItemActions
          kind={kind}
          id={id}
          title={title}
          publishedAt={publishedAt ?? null}
          first={first}
          last={last}
          empty={empty}
        />
        {add && (
          <Link
            href={add.href as `/admin/academy/${string}`}
            className="inline-flex min-h-11 items-center self-start font-semibold text-primary underline-offset-4 hover:underline"
          >
            + {add.label}
          </Link>
        )}
      </div>
      {children}
    </li>
  );
}

export default async function Page({ params }: PageProps<'/[locale]/admin/academy'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.academy' });
  const { paths, failed } = await loadAcademyTree();
  const followed = new Set(paths.map((path) => path.unlock_after_path).filter(Boolean));
  const nested = 'flex flex-col gap-3 border-s-2 border-border ps-3 sm:ps-5';

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('title')}</h1>
        <Link href="/admin/academy/path/new" className={buttonStyles()}>
          {t('newPath')}
        </Link>
      </div>
      <p className="text-muted-foreground">{t('lead')}</p>

      {failed && <Notice kind="error" title={t('loadFailed')} />}
      {!failed && paths.length === 0 && <Notice title={t('empty')} />}

      <ol className="flex flex-col gap-6">
        {paths.map((path, p) => (
          <Row
            key={path.id}
            locale={locale}
            kind="path"
            id={path.id}
            title={titleOf(path, locale)}
            publishedAt={path.published_at}
            first={p === 0}
            last={p === paths.length - 1}
            empty={path.courses.length === 0 && !followed.has(path.id)}
            details={
              <p className="text-sm text-muted-foreground">
                {path.unlock_level || path.unlock_after_path
                  ? t('opens', {
                      level: path.unlock_level
                        ? t(`form.levels.${path.unlock_level as UnlockLevel}`)
                        : '',
                      after: titleOf(
                        paths.find((other) => other.id === path.unlock_after_path) ?? {
                          title_ar: '',
                          title_en: '',
                        },
                        locale,
                      ),
                      both:
                        path.unlock_level && path.unlock_after_path
                          ? 'both'
                          : path.unlock_level
                            ? 'level'
                            : 'after',
                    })
                  : t('opensFree')}
              </p>
            }
            add={{ href: `/admin/academy/course/new?parent=${path.id}`, label: t('addCourse') }}
          >
            {path.courses.length > 0 && (
              <ol className={nested}>
                {path.courses.map((course, c) => (
                  <Row
                    key={course.id}
                    locale={locale}
                    kind="course"
                    id={course.id}
                    title={titleOf(course, locale)}
                    publishedAt={course.published_at}
                    first={c === 0}
                    last={c === path.courses.length - 1}
                    empty={course.units.length === 0 && !course.final}
                    details={
                      <QuizLine
                        locale={locale}
                        quiz={course.final}
                        kind="course"
                        parentId={course.id}
                      />
                    }
                    add={{
                      href: `/admin/academy/unit/new?parent=${course.id}`,
                      label: t('addUnit'),
                    }}
                  >
                    {course.units.length > 0 && (
                      <ol className={nested}>
                        {course.units.map((unit, u) => (
                          <Row
                            key={unit.id}
                            locale={locale}
                            kind="unit"
                            id={unit.id}
                            title={titleOf(unit, locale)}
                            first={u === 0}
                            last={u === course.units.length - 1}
                            empty={unit.lessons.length === 0 && !unit.quiz}
                            details={
                              <QuizLine
                                locale={locale}
                                quiz={unit.quiz}
                                kind="unit"
                                parentId={unit.id}
                              />
                            }
                            add={{
                              href: `/admin/academy/lesson/new?parent=${unit.id}`,
                              label: t('addLesson'),
                            }}
                          >
                            {unit.lessons.length > 0 && (
                              <ol className={nested}>
                                {unit.lessons.map((lesson, l) => (
                                  <Row
                                    key={lesson.id}
                                    locale={locale}
                                    kind="lesson"
                                    id={lesson.id}
                                    title={titleOf(lesson, locale)}
                                    publishedAt={lesson.published_at}
                                    first={l === 0}
                                    last={l === unit.lessons.length - 1}
                                    empty={lesson.finished === 0}
                                    details={
                                      <p className="text-sm text-muted-foreground">
                                        {t('finished', { count: lesson.finished })}
                                        {!lesson.video_url && ` · ${t('noVideo')}`}
                                      </p>
                                    }
                                  />
                                ))}
                              </ol>
                            )}
                          </Row>
                        ))}
                      </ol>
                    )}
                  </Row>
                ))}
              </ol>
            )}
          </Row>
        ))}
      </ol>
    </>
  );
}
