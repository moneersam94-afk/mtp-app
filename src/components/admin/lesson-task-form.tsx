'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/field';
import {
  isLessonTaskTemplate,
  lessonTaskTemplates,
  taskValueForText,
  taskValueKind,
  type AdminLessonTask,
  type LessonTaskTemplate,
} from '@/lib/lesson-tasks';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { OutcomeNotice, Section, useAction } from './trade-actions';

/**
 * A lesson's practical task: a template from the list, its number where it has one, and a
 * line showing how the subscriber will read it. Saving with no task removes it.
 */
export function LessonTaskForm({ lessonId, task }: { lessonId: number; task: AdminLessonTask }) {
  const t = useTranslations('admin.academy.task');
  const userT = useTranslations('academy.task');
  const errorsT = useTranslations('admin.errors');
  const action = useAction();
  const [template, setTemplate] = useState<LessonTaskTemplate | ''>(task.template ?? '');
  const [value, setValue] = useState(task.value ?? '');
  const [missing, setMissing] = useState(false);
  const kind = template ? taskValueKind(template) : null;

  async function save() {
    const needsValue = kind !== null;
    const trimmed = value.trim();
    setMissing(needsValue && trimmed === '');
    if (needsValue && trimmed === '') return;
    await action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_set_lesson_task', {
          p_lesson_id: lessonId,
          p_template: template,
          p_value: needsValue ? trimmed : '',
          p_request_id: requestId,
        }),
      () => (template ? t('saved') : t('removed')),
    );
  }

  return (
    <Section id="lesson-task" title={t('title')} hint={t('hint')}>
      <OutcomeNotice outcome={action.outcome} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label={t('template')}
          value={template}
          onChange={(event) => {
            const next = event.target.value;
            setTemplate(isLessonTaskTemplate(next) ? next : '');
            setMissing(false);
          }}
        >
          <option value="">{t('none')}</option>
          {lessonTaskTemplates.map((name) => (
            <option key={name} value={name}>
              {t(`templates.${name}`)}
            </option>
          ))}
        </SelectField>
        {kind !== null && (
          <TextField
            label={t(`value.${kind}`)}
            hint={t(`valueHint.${kind}`)}
            inputMode="decimal"
            dir="ltr"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            {...(missing && { error: errorsT('required') })}
          />
        )}
      </div>
      {template && (kind === null || value.trim() !== '') && (
        <p className="text-muted-foreground">
          {t('preview')}{' '}
          <span className="text-foreground">
            {userT(`templates.${template}`, {
              value: taskValueForText({ template, value: value.trim() }),
            })}
          </span>
        </p>
      )}
      {task.template && (
        <p className="text-sm text-muted-foreground tabular-nums">
          {t('stats', { started: task.started, completed: task.completed })} {t('keepsDone')}
        </p>
      )}
      <Button className="self-start" busy={action.busy} onClick={save}>
        {t('save')}
      </Button>
    </Section>
  );
}
