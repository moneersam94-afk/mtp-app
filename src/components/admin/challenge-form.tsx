'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice, Tag } from '@/components/ui/display';
import {
  Checkbox,
  ChoiceGroup,
  Radio,
  SelectField,
  TextAreaField,
  TextField,
} from '@/components/ui/field';
import { Link, useRouter } from '@/i18n/navigation';
import {
  adminErrorKey,
  isPositiveDecimal,
  localInputToIso,
  type AdminErrorKey,
} from '@/lib/admin/trades';
import {
  challengeIcons,
  challengeRepeats,
  challengeSegments,
  challengeTemplates,
  countedTemplates,
  isDemoTemplate,
  isoToLocalInput,
  percentTemplates,
  segmentLevels,
  segmentRanks,
  type AdminChallenge,
  type ChallengeTemplate,
} from '@/lib/challenges';
import { supabaseBrowser } from '@/lib/supabase/browser';

type Text =
  | 'titleAr'
  | 'titleEn'
  | 'descriptionAr'
  | 'descriptionEn'
  | 'starts'
  | 'ends'
  | 'reward'
  | 'maxWinners'
  | 'budget';
type Problem = Text | 'tasks' | 'cap' | 'segmentValue';

/**
 * Creates a draft, or changes one (`challenge` with `editId`), or starts from a copy of an
 * earlier challenge (`challenge` without `editId`). The database checks every rule again;
 * the form explains them.
 */
export function ChallengeForm({
  challenge,
  editId,
  demoHold,
}: {
  challenge?: AdminChallenge;
  editId?: number;
  /** Minutes a demo position must stay open to count; null keeps demo tasks locked. */
  demoHold: number | null;
}) {
  const t = useTranslations('admin.challenges');
  const errorsT = useTranslations('admin.errors');
  const router = useRouter();
  const [requestId] = useState(() => crypto.randomUUID());
  const [text, setText] = useState<Record<Text, string>>({
    titleAr: challenge?.title_ar ?? '',
    titleEn: challenge?.title_en ?? '',
    descriptionAr: challenge?.description_ar ?? '',
    descriptionEn: challenge?.description_en ?? '',
    // A copy starts again: its dates are the admin's to choose.
    starts: challenge && editId ? isoToLocalInput(challenge.starts_at) : '',
    ends: challenge && editId ? isoToLocalInput(challenge.ends_at) : '',
    reward: challenge?.reward ?? '',
    maxWinners: challenge?.max_winners ? String(challenge.max_winners) : '',
    budget: challenge?.budget ?? '',
  });
  const [icon, setIcon] = useState<string>(challenge?.icon ?? 'trophy');
  const [segment, setSegment] = useState<string>(challenge?.segment ?? 'everyone');
  const [segmentValue, setSegmentValue] = useState<string>(challenge?.segment_value ?? '');
  const [repeat, setRepeat] = useState<string>(challenge?.repeat ?? 'none');
  const [tasks, setTasks] = useState<Partial<Record<ChallengeTemplate, string>>>(
    Object.fromEntries(
      (challenge?.tasks ?? []).map((task) => [task.template, String(task.target)]),
    ),
  );
  const [problems, setProblems] = useState<Partial<Record<Problem, true>>>({});
  const [error, setError] = useState<{ key: AdminErrorKey; detail?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (name: Text) => (event: { target: { value: string } }) =>
    setText((current) => ({ ...current, [name]: event.target.value }));

  function check() {
    const found: Partial<Record<Problem, true>> = {};
    if (text.titleAr.trim().length < 3) found.titleAr = true;
    if (text.titleEn.trim().length < 3) found.titleEn = true;
    const starts = localInputToIso(text.starts);
    const ends = localInputToIso(text.ends);
    if (!starts) found.starts = true;
    if (!ends || (starts && ends <= starts)) found.ends = true;
    if (!isPositiveDecimal(text.reward.trim(), 6)) found.reward = true;
    if (text.maxWinners.trim() && !/^[1-9][0-9]{0,6}$/.test(text.maxWinners.trim()))
      found.maxWinners = true;
    if (text.budget.trim() && !isPositiveDecimal(text.budget.trim(), 6)) found.budget = true;
    if (!text.maxWinners.trim() && !text.budget.trim()) found.cap = true;
    const chosen = Object.entries(tasks);
    if (chosen.length === 0) found.tasks = true;
    if (chosen.some(([, target]) => !/^[1-9][0-9]{0,2}$/.test(target ?? ''))) found.tasks = true;
    if ((segment === 'level' || segment === 'rank') && !segmentValue) found.segmentValue = true;
    return found;
  }

  // One template: a box to choose it and, when it counts to more than one, its target. Demo
  // tasks stay locked until the admin sets the holding time (demo.challenge_min_hold_minutes).
  function taskRow(template: ChallengeTemplate) {
    const chosen = tasks[template] !== undefined;
    const locked = demoHold === null && isDemoTemplate(template) && !chosen;
    return (
      <div key={template} className="flex flex-wrap items-center gap-x-4">
        <Checkbox
          label={t(`templates.${template}`)}
          checked={chosen}
          disabled={locked}
          onChange={(event) =>
            setTasks((current) => {
              const next = { ...current };
              if (event.target.checked) next[template] = '1';
              else delete next[template];
              return next;
            })
          }
        />
        {chosen && countedTemplates.includes(template) && (
          <TextField
            label={percentTemplates.includes(template) ? t('form.percent') : t('form.target')}
            inputMode="numeric"
            className="w-28"
            value={tasks[template] ?? ''}
            onChange={(event) =>
              setTasks((current) => ({
                ...current,
                [template]: event.target.value.replace(/\D/g, ''),
              }))
            }
          />
        )}
      </div>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = check();
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setError(null);
    const { data, error: failed } = await supabaseBrowser().rpc('admin_save_challenge', {
      // A new draft has no id: the database reads null that way.
      p_id: (editId ?? null) as number,
      p_challenge: {
        title_ar: text.titleAr,
        title_en: text.titleEn,
        description_ar: text.descriptionAr,
        description_en: text.descriptionEn,
        icon,
        starts_at: localInputToIso(text.starts),
        ends_at: localInputToIso(text.ends),
        reward: text.reward.trim(),
        segment,
        segment_value: segmentValue,
        max_winners: text.maxWinners.trim(),
        budget: text.budget.trim(),
        repeat,
        tasks: challengeTemplates
          .filter((template) => tasks[template] !== undefined)
          .map((template) => ({ template, target: Number(tasks[template]) })),
      },
      p_request_id: requestId,
    });
    if (failed || data === null) {
      setBusy(false);
      setError({ key: adminErrorKey(failed), ...(failed?.message && { detail: failed.message }) });
      return;
    }
    router.push(`/admin/challenges/${data}`);
    router.refresh();
  }

  const problem = (name: Problem, message = errorsT('required')) =>
    problems[name] ? { error: message } : {};

  return (
    <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
      {error && (
        <Notice
          kind="error"
          title={error.key === 'conflict' ? t('actions.errors.conflict') : errorsT(error.key)}
        >
          {error.key === 'invalid' && error.detail && <bdi dir="ltr">{error.detail}</bdi>}
        </Notice>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('form.titleAr')}
          dir="rtl"
          maxLength={80}
          value={text.titleAr}
          onChange={set('titleAr')}
          {...problem('titleAr', t('form.titleError'))}
        />
        <TextField
          label={t('form.titleEn')}
          dir="ltr"
          maxLength={80}
          value={text.titleEn}
          onChange={set('titleEn')}
          {...problem('titleEn', t('form.titleError'))}
        />
        <TextAreaField
          label={t('form.descriptionAr')}
          dir="rtl"
          maxLength={500}
          value={text.descriptionAr}
          onChange={set('descriptionAr')}
        />
        <TextAreaField
          label={t('form.descriptionEn')}
          dir="ltr"
          maxLength={500}
          value={text.descriptionEn}
          onChange={set('descriptionEn')}
        />
      </div>

      <ChoiceGroup legend={t('form.icon')}>
        <div className="flex flex-wrap gap-x-5">
          {challengeIcons.map((name) => (
            <Radio
              key={name}
              name="icon"
              label={t(`icons.${name}`)}
              checked={icon === name}
              onChange={() => setIcon(name)}
            />
          ))}
        </div>
      </ChoiceGroup>

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          type="datetime-local"
          label={t('form.starts')}
          value={text.starts}
          onChange={set('starts')}
          {...problem('starts')}
        />
        <TextField
          type="datetime-local"
          label={t('form.ends')}
          hint={t('form.timeHint')}
          value={text.ends}
          onChange={set('ends')}
          {...problem('ends', t('form.endsError'))}
        />
      </div>

      <ChoiceGroup legend={t('form.tasks')}>
        <p className="text-sm text-muted-foreground">{t('form.tasksHint')}</p>
        {challengeTemplates.filter((template) => !isDemoTemplate(template)).map(taskRow)}
        <div
          className="mt-2 flex flex-col gap-2 rounded-xl bg-muted/50 p-4"
          data-testid="demo-tasks"
        >
          <p className="flex flex-wrap items-center gap-2 font-semibold">
            {t('form.demoTasks')}
            <Tag>{t('form.demoTag')}</Tag>
          </p>
          {demoHold === null ? (
            <p className="text-sm text-muted-foreground">
              {t('form.demoLocked')}{' '}
              <Link
                href="/admin/demo"
                className="font-semibold text-primary underline underline-offset-4"
              >
                {t('form.demoSettings')}
              </Link>
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t('form.demoHint', { minutes: demoHold })}
            </p>
          )}
          {challengeTemplates.filter(isDemoTemplate).map(taskRow)}
        </div>
        {problems.tasks && <p className="text-sm text-destructive">{t('form.tasksError')}</p>}
      </ChoiceGroup>

      <div className="grid gap-4 sm:grid-cols-3">
        <TextField
          label={t('form.reward')}
          hint={t('form.rewardHint')}
          inputMode="decimal"
          dir="ltr"
          value={text.reward}
          onChange={set('reward')}
          {...problem('reward', errorsT('amount', { decimals: 6 }))}
        />
        <TextField
          label={t('form.maxWinners')}
          inputMode="numeric"
          dir="ltr"
          value={text.maxWinners}
          onChange={set('maxWinners')}
          {...problem('maxWinners', t('form.wholeNumber'))}
        />
        <TextField
          label={t('form.budget')}
          inputMode="decimal"
          dir="ltr"
          value={text.budget}
          onChange={set('budget')}
          {...problem('budget', errorsT('amount', { decimals: 6 }))}
        />
      </div>
      <p className={problems.cap ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
        {t('form.capHint')}
      </p>

      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          label={t('form.segment')}
          value={segment}
          onChange={(event) => {
            setSegment(event.target.value);
            setSegmentValue('');
          }}
        >
          {challengeSegments.map((name) => (
            <option key={name} value={name}>
              {t(`segments.${name}`)}
            </option>
          ))}
        </SelectField>
        {(segment === 'level' || segment === 'rank') && (
          <SelectField
            label={t('form.segmentValue')}
            value={segmentValue}
            onChange={(event) => setSegmentValue(event.target.value)}
            {...problem('segmentValue')}
          >
            <option value="">{t('form.choose')}</option>
            {(segment === 'level' ? segmentLevels : segmentRanks).map((name) => (
              <option key={name} value={name}>
                {t(`segmentValues.${name}`)}
              </option>
            ))}
          </SelectField>
        )}
        <SelectField
          label={t('form.repeat')}
          hint={t('form.repeatHint')}
          value={repeat}
          onChange={(event) => setRepeat(event.target.value)}
        >
          {challengeRepeats.map((name) => (
            <option key={name} value={name}>
              {t(`repeats.${name}`)}
            </option>
          ))}
        </SelectField>
      </div>

      <Button type="submit" disabled={busy} className="self-start">
        {editId ? t('form.saveChanges') : t('form.saveDraft')}
      </Button>
    </form>
  );
}
