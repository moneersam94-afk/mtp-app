import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { AcademyItemForm } from '@/components/admin/academy-form';
import { LessonTaskForm } from '@/components/admin/lesson-task-form';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { isAcademyKind, titleOf } from '@/lib/academy';
import { findItem, loadAcademyTree, loadLessonTask } from '@/lib/admin/academy';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/academy/[kind]/[id]'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('academy.title') };
}

const parentKind = { course: 'path', unit: 'course', lesson: 'unit' } as const;

// /admin/academy/<kind>/new?parent=<id> creates; /admin/academy/<kind>/<id> changes.
export default async function Page({
  params,
  searchParams,
}: PageProps<'/[locale]/admin/academy/[kind]/[id]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.academy' });
  const { kind, id: rawId } = await params;
  if (!isAcademyKind(kind)) notFound();
  const { paths, failed } = await loadAcademyTree();

  const isNew = rawId === 'new';
  const id = Number(rawId);
  const parentId = Number((await searchParams).parent);
  if (!isNew && !(Number.isInteger(id) && id > 0)) notFound();

  const found = !failed && !isNew ? findItem(paths, kind, id) : null;
  const parent =
    !failed && isNew && kind !== 'path' && Number.isInteger(parentId) && parentId > 0
      ? findItem(paths, parentKind[kind], parentId)
      : null;
  if (!failed && !isNew && !found) notFound();
  if (!failed && isNew && kind !== 'path' && !parent) notFound();

  const trail = found ? found.trail : parent ? [...parent.trail, parent.item] : [];
  const task = found && kind === 'lesson' ? await loadLessonTask(id) : null;
  const messages = task ? await getMessages({ locale }) : null;
  const otherPaths = paths
    .filter((path) => kind === 'path' && path.id !== id)
    .map((path) => ({ id: path.id, title: titleOf(path, locale) }));

  return (
    <>
      <Link
        href="/admin/academy"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t('back')}
      </Link>
      {trail.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {trail.map((item) => titleOf(item, locale)).join(' › ')}
        </p>
      )}
      <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">
        {isNew ? t(`new.${kind}`) : t(`edit.${kind}`)}
      </h1>
      {failed ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : (
        <AcademyItemForm
          kind={kind}
          {...(found && { item: found.item })}
          {...(parent && { parentId: parent.item.id })}
          otherPaths={otherPaths}
        />
      )}
      {task && messages && (
        // The task's preview reads the subscriber's own wording.
        <NextIntlClientProvider
          messages={{
            language: messages.language,
            money: messages.money,
            auth: messages.auth,
            admin: messages.admin,
            academy: { task: messages.academy.task },
          }}
        >
          <LessonTaskForm lessonId={id} task={task} />
        </NextIntlClientProvider>
      )}
    </>
  );
}
