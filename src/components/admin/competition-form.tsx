'use client';

import { Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { Checkbox, TextAreaField, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import {
  adminErrorKey,
  isPositiveDecimal,
  localInputToIso,
  type AdminErrorKey,
} from '@/lib/admin/trades';
import { isoToLocalInput } from '@/lib/challenges';
import { MAX_PLACES, type AdminCompetition } from '@/lib/competitions';
import { supabaseBrowser } from '@/lib/supabase/browser';

type Text =
  | 'titleAr'
  | 'titleEn'
  | 'descriptionAr'
  | 'descriptionEn'
  | 'starts'
  | 'ends'
  | 'joinUntil'
  | 'startBalance'
  | 'minTrades';
type Problem = Text | 'places';

/**
 * Creates a draft competition, or changes one (`editId`), or starts from a copy of an
 * earlier one (`competition` without `editId`). The database checks every rule again; the
 * form explains them. Every value is the admin's: nothing is filled in by default.
 */
export function CompetitionForm({
  competition,
  editId,
}: {
  competition?: AdminCompetition;
  editId?: number;
}) {
  const t = useTranslations('admin.competitions');
  const errorsT = useTranslations('admin.errors');
  const router = useRouter();
  const [requestId] = useState(() => crypto.randomUUID());
  const [text, setText] = useState<Record<Text, string>>({
    titleAr: competition?.title_ar ?? '',
    titleEn: competition?.title_en ?? '',
    descriptionAr: competition?.description_ar ?? '',
    descriptionEn: competition?.description_en ?? '',
    // A copy starts again: its dates are the admin's to choose.
    starts: competition && editId ? isoToLocalInput(competition.starts_at) : '',
    ends: competition && editId ? isoToLocalInput(competition.ends_at) : '',
    joinUntil: competition && editId ? isoToLocalInput(competition.join_until) : '',
    startBalance: competition?.start_balance ?? '',
    minTrades: competition ? String(competition.min_trades) : '',
  });
  const [repeats, setRepeats] = useState(competition?.repeats_monthly ?? false);
  const [places, setPlaces] = useState<string[]>(competition?.places ?? ['']);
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
    const joinUntil = localInputToIso(text.joinUntil);
    if (!starts) found.starts = true;
    if (!ends || (starts && ends <= starts)) found.ends = true;
    if (!joinUntil || (starts && joinUntil < starts) || (ends && joinUntil > ends)) {
      found.joinUntil = true;
    }
    if (!isPositiveDecimal(text.startBalance.trim(), 6)) found.startBalance = true;
    if (!/^(0|[1-9][0-9]{0,3})$/.test(text.minTrades.trim()) || Number(text.minTrades) > 1000) {
      found.minTrades = true;
    }
    if (places.length === 0 || places.some((amount) => !isPositiveDecimal(amount.trim(), 6))) {
      found.places = true;
    }
    return found;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = check();
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setError(null);
    const { data, error: failed } = await supabaseBrowser().rpc('admin_save_competition', {
      // A new draft has no id: the database reads null that way.
      p_id: (editId ?? null) as number,
      p_competition: {
        title_ar: text.titleAr,
        title_en: text.titleEn,
        description_ar: text.descriptionAr,
        description_en: text.descriptionEn,
        starts_at: localInputToIso(text.starts),
        ends_at: localInputToIso(text.ends),
        join_until: localInputToIso(text.joinUntil),
        start_balance: text.startBalance.trim(),
        min_trades: Number(text.minTrades.trim()),
        repeats_monthly: repeats,
        places: places.map((amount) => amount.trim()),
      },
      p_request_id: requestId,
    });
    if (failed || data === null) {
      setBusy(false);
      setError({ key: adminErrorKey(failed), ...(failed?.message && { detail: failed.message }) });
      return;
    }
    router.push(`/admin/competitions/${data}`);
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

      <div className="grid gap-4 sm:grid-cols-3">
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
          value={text.ends}
          onChange={set('ends')}
          {...problem('ends', t('form.endsError'))}
        />
        <TextField
          type="datetime-local"
          label={t('form.joinUntil')}
          hint={t('form.joinUntilHint')}
          value={text.joinUntil}
          onChange={set('joinUntil')}
          {...problem('joinUntil', t('form.joinUntilError'))}
        />
      </div>
      <p className="text-sm text-muted-foreground">{t('form.timeHint')}</p>

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('form.startBalance')}
          hint={t('form.startBalanceHint')}
          inputMode="decimal"
          dir="ltr"
          value={text.startBalance}
          onChange={set('startBalance')}
          {...problem('startBalance', errorsT('amount', { decimals: 6 }))}
        />
        <TextField
          label={t('form.minTrades')}
          hint={t('form.minTradesHint')}
          inputMode="numeric"
          dir="ltr"
          value={text.minTrades}
          onChange={set('minTrades')}
          {...problem('minTrades', t('form.minTradesError'))}
        />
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
