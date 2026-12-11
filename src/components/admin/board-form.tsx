'use client';

import { Plus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { Checkbox, SelectField, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { adminErrorKey, isPositiveDecimal, type AdminErrorKey } from '@/lib/admin/trades';
import {
  boardKinds,
  monthName,
  upcomingMonths,
  type AdminMonthlyBoard,
  type BoardKind,
} from '@/lib/boards';
import { MAX_PLACES } from '@/lib/competitions';
import { supabaseBrowser } from '@/lib/supabase/browser';

/**
 * A board's prizes for one month, as a draft: new, changed (`editId`), or started from an
 * earlier month's (`board` without `editId`). Every amount is the admin's; publishing them
 * is a separate step with a fresh code.
 */
export function BoardForm({ board, editId }: { board?: AdminMonthlyBoard; editId?: number }) {
  const t = useTranslations('admin.boards');
  const errorsT = useTranslations('admin.errors');
  const locale = useLocale();
  const router = useRouter();
  const [requestId] = useState(() => crypto.randomUUID());
  const months = upcomingMonths();
  const [kind, setKind] = useState<BoardKind | ''>(
    board && (boardKinds as readonly string[]).includes(board.kind)
      ? (board.kind as BoardKind)
      : '',
  );
  // A copy chooses its month again; a draft keeps its own.
  const [month, setMonth] = useState(board && editId ? board.month : '');
  const [places, setPlaces] = useState<string[]>(board?.places ?? ['']);
  const [repeats, setRepeats] = useState(board?.repeats_monthly ?? false);
  const [problems, setProblems] = useState<{ kind?: true; month?: true; places?: true }>({});
  const [error, setError] = useState<{ key: AdminErrorKey | 'monthTaken'; detail?: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const monthChoices = month && !months.includes(month) ? [month, ...months] : months;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found: typeof problems = {};
    if (!kind) found.kind = true;
    if (!month) found.month = true;
    if (places.length === 0 || places.some((amount) => !isPositiveDecimal(amount.trim(), 6))) {
      found.places = true;
    }
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setError(null);
    const { data, error: failed } = await supabaseBrowser().rpc('admin_save_monthly_board', {
      // A new draft has no id: the database reads null that way.
      p_id: (editId ?? null) as number,
      p_board: {
        kind,
        month,
        places: places.map((amount) => amount.trim()),
        repeats_monthly: repeats,
      },
      p_request_id: requestId,
    });
    if (failed || data === null) {
      setBusy(false);
      setError(
        failed?.hint === 'month_taken'
          ? { key: 'monthTaken' }
          : { key: adminErrorKey(failed), ...(failed?.message && { detail: failed.message }) },
      );
      return;
    }
    router.push(`/admin/boards/${data}`);
    router.refresh();
  }

  return (
    <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
      {error && (
        <Notice
          kind="error"
          title={
            error.key === 'monthTaken'
              ? t('form.monthTaken')
              : error.key === 'conflict'
                ? t('actions.errors.conflict')
                : errorsT(error.key)
          }
        >
          {error.key === 'invalid' && error.detail && <bdi dir="ltr">{error.detail}</bdi>}
        </Notice>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label={t('form.kind')}
          value={kind}
          disabled={Boolean(editId)}
          onChange={(event) => setKind(event.target.value as BoardKind | '')}
          {...(problems.kind && { error: errorsT('required') })}
        >
          <option value="">{t('form.choose')}</option>
          {boardKinds.map((value) => (
            <option key={value} value={value}>
              {t(`kinds.${value}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('form.month')}
          hint={t('form.monthHint')}
          value={month}
          onChange={(event) => setMonth(event.target.value)}
          {...(problems.month && { error: errorsT('required') })}
        >
          <option value="">{t('form.choose')}</option>
          {monthChoices.map((value) => (
            <option key={value} value={value}>
              {monthName(value, locale)}
            </option>
          ))}
        </SelectField>
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="font-semibold">{t('form.places')}</legend>
        <p className="text-sm text-muted-foreground">{t('form.placesHint')}</p>
        <ol className="flex flex-col gap-3">
          {places.map((amount, index) => (
            <li key={index} className="flex items-end gap-2">
              <TextField
                label={t('form.place', { place: index + 1 })}
                inputMode="decimal"
                dir="ltr"
                className="w-40"
                value={amount}
                onChange={(event) =>
                  setPlaces((current) =>
                    current.map((value, at) => (at === index ? event.target.value : value)),
                  )
                }
              />
              {places.length > 1 && (
                <Button
                  type="button"
                  variant="secondary"
                  aria-label={t('form.removePlace', { place: index + 1 })}
                  onClick={() => setPlaces((current) => current.filter((_, at) => at !== index))}
                >
                  <X aria-hidden="true" className="size-4" />
                </Button>
              )}
            </li>
          ))}
        </ol>
        {problems.places && (
          <p className="text-sm text-destructive">{errorsT('amount', { decimals: 6 })}</p>
        )}
        {places.length < MAX_PLACES && (
          <Button
            type="button"
            variant="secondary"
            className="self-start"
            onClick={() => setPlaces((current) => [...current, ''])}
          >
            <Plus aria-hidden="true" className="size-4" />
            {t('form.addPlace')}
          </Button>
        )}
      </fieldset>

      <div className="flex flex-col gap-1">
        <Checkbox
          label={t('form.repeats')}
          checked={repeats}
          onChange={(event) => setRepeats(event.target.checked)}
        />
        <p className="text-sm text-muted-foreground">{t('form.repeatsHint')}</p>
      </div>

      <Button type="submit" disabled={busy} className="self-start">
        {editId ? t('form.saveChanges') : t('form.saveDraft')}
      </Button>
    </form>
  );
}
