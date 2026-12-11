/** The practical tasks a lesson may end with, in the order the admin picks from. */
export const lessonTaskTemplates = [
  'risk_max',
  'sl_and_tp',
  'reward_risk_min',
  'leverage_max',
  'pending_order',
  'partial_close',
  'positions_closed',
  'positions_closed_sl',
  'return_min',
  'demo_trades_joined',
  'demo_auto_on',
  'competition_joined',
] as const;
export type LessonTaskTemplate = (typeof lessonTaskTemplates)[number];

export const isLessonTaskTemplate = (value: unknown): value is LessonTaskTemplate =>
  typeof value === 'string' && (lessonTaskTemplates as readonly string[]).includes(value);

/**
 * What a template's number is: a share in percent, a ratio, a whole count, a leverage, or
 * nothing. The database checks the same ranges.
 */
export type TaskValueKind = 'percent' | 'ratio' | 'count' | 'leverage' | null;

export function taskValueKind(template: LessonTaskTemplate): TaskValueKind {
  switch (template) {
    case 'risk_max':
    case 'return_min':
      return 'percent';
    case 'reward_risk_min':
      return 'ratio';
    case 'leverage_max':
      return 'leverage';
    case 'positions_closed':
    case 'positions_closed_sl':
    case 'demo_trades_joined':
      return 'count';
    default:
      return null;
  }
}

/** Whether the task shows a bar: a count or a return. The others are done or not. */
export const taskHasSteps = (template: LessonTaskTemplate): boolean =>
  taskValueKind(template) === 'count' || template === 'return_min';

/** Where the subscriber goes to do the task. */
export function taskPlace(
  template: LessonTaskTemplate,
): '/demo/trading' | '/demo/trades' | '/demo/competition' {
  if (template === 'demo_trades_joined' || template === 'demo_auto_on') return '/demo/trades';
  if (template === 'competition_joined') return '/demo/competition';
  return '/demo/trading';
}

/** A lesson's task as the subscriber sees it. Numbers come as text, as the database wrote them. */
export type LessonTask = {
  template: LessonTaskTemplate;
  value: string | null;
  progress: string;
  goal: string;
  started_at: string;
  completed_at: string | null;
};

/** Reads what get_lesson_task returned; anything unexpected reads as no task. */
export function readLessonTask(raw: unknown): LessonTask | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (!isLessonTaskTemplate(row.template)) return null;
  const textOf = (key: string) => (typeof row[key] === 'string' ? (row[key] as string) : null);
  const progress = textOf('progress');
  const goal = textOf('goal');
  const started = textOf('started_at');
  if (progress === null || goal === null || started === null) return null;
  return {
    template: row.template,
    value: textOf('value'),
    progress,
    goal,
    started_at: started,
    completed_at: textOf('completed_at'),
  };
}

/** A lesson's task as the admin edits it, with how many started and finished it. */
export type AdminLessonTask = {
  template: LessonTaskTemplate | null;
  value: string | null;
  started: number;
  completed: number;
};

export function readAdminLessonTask(raw: unknown): AdminLessonTask {
  const row =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const count = (value: unknown) =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
  return {
    template: isLessonTaskTemplate(row.template) ? row.template : null,
    value: typeof row.value === 'string' ? row.value : null,
    started: count(row.started),
    completed: count(row.completed),
  };
}

/** The value a message needs: whole counts and leverages as numbers, for plurals. */
export function taskValueForText(task: Pick<LessonTask, 'template' | 'value'>): string | number {
  const kind = taskValueKind(task.template);
  if (task.value === null) return '';
  return kind === 'count' || kind === 'leverage' ? Number(task.value) : task.value;
}
