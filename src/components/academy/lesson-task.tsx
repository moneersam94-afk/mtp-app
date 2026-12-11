import { CircleCheck, Target } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { buttonStyles } from '@/components/ui/button-styles';
import { Notice, Progress, Tag } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import {
  readLessonTask,
  taskHasSteps,
  taskPlace,
  taskValueForText,
  type LessonTask,
} from '@/lib/lesson-tasks';
import { supabaseServer } from '@/lib/supabase/server';

const places = {
  '/demo/trading': 'trading',
  '/demo/trades': 'trades',
  '/demo/competition': 'competition',
} as const;

/** Reads the task; seeing it starts it, and it is checked at once. */
async function loadTask(lessonId: number): Promise<{ task: LessonTask | null; failed: boolean }> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_lesson_task', { p_lesson_id: lessonId });
  return { task: error ? null : readLessonTask(data), failed: Boolean(error) };
}

/**
 * The practical task a lesson ends with, from the subscriber's own demo account: what to
 * do, how far they are, and where to do it. Nothing shows when the lesson has no task.
 */
export async function LessonTaskCard({ locale, lessonId }: { locale: Locale; lessonId: number }) {
  const t = await getTranslations({ locale, namespace: 'academy.task' });
  const { task, failed } = await loadTask(lessonId);
  if (failed) return <Notice kind="error" title={t('failed')} />;
  if (!task) return null;

  const done = task.completed_at !== null;
  const place = taskPlace(task.template);
  const steps = taskHasSteps(task.template);
  const progress = Number(task.progress);
  const goal = Number(task.goal);

  return (
    <section
      aria-labelledby="task-title"
      className="flex flex-col gap-4 rounded-2xl bg-card p-5"
      data-testid="lesson-task"
    >
      <div className="flex flex-wrap items-center gap-2">
        {done ? (
          <CircleCheck aria-hidden="true" className="size-6 shrink-0 text-profit" />
        ) : (
          <Target aria-hidden="true" className="size-6 shrink-0 text-tint" />
        )}
        <h2 id="task-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
        <Tag>{t('demo')}</Tag>
      </div>
      <p className="text-lg">
        {t(`templates.${task.template}`, { value: taskValueForText(task) })}
      </p>

      {done ? (
        <p className="font-semibold text-profit">{t('done')}</p>
      ) : steps && goal > 0 ? (
        <Progress
          label={t('progressLabel')}
          value={Math.max(0, Math.min(progress, goal))}
          max={goal}
          text={
            task.template === 'return_min'
              ? t('return', { progress: task.progress, goal: task.goal })
              : t('count', { progress: task.progress, goal: task.goal })
          }
        />
      ) : (
        <p className="text-muted-foreground">{t('notYet')}</p>
      )}

      <p className="text-sm text-muted-foreground">{t('rule')}</p>
      {!done && (
        <Link href={place} className={`${buttonStyles({ variant: 'secondary' })} self-start`}>
          {t(`go.${places[place]}`)}
        </Link>
      )}
    </section>
  );
}
