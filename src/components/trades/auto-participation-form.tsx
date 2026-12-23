'use client';

import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { Checkbox, ChoiceGroup, CodeField, Radio } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import { parseUsdt } from '@/lib/money';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { cn } from '@/lib/utils';
import { isAutoPercent, joinErrorKey, type JoinErrorKey } from '@/lib/trades/join';

import type { AutoSettings } from './types';

/**
 * Joining automatically when a trade opens: on or off, a share, and which instruments. The
 * demo space saves its own setting through its own function, with its own rules text.
 */
export function AutoParticipationForm({
  settings,
  instruments,
  rpc = 'set_my_auto_participation',
  rules,
}: {
  settings: AutoSettings | null;
  instruments: string[];
  rpc?: 'set_my_auto_participation' | 'set_my_demo_auto_participation';
  rules?: string;
}) {
  const t = useTranslations('trades');
  const router = useRouter();
  const [enabled, setEnabled] = useState(settings?.enabled ?? false);
  const [percent, setPercent] = useState(settings ? parseUsdt(settings.percent).toFixed() : '');
  const [onlySome, setOnlySome] = useState(Boolean(settings?.instruments));
  const [chosen, setChosen] = useState<string[]>(settings?.instruments ?? []);
  const [problems, setProblems] = useState({ percent: false, instruments: false });
  const [outcome, setOutcome] = useState<'saved' | JoinErrorKey | null>(null);
  const [busy, setBusy] = useState(false);
  // Folded to one line until opened: most visits only need to see whether it is on.
  const [open, setOpen] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    // Switched off, the share is kept as it was: it matters only when switched on again.
    const share = enabled || isAutoPercent(percent) ? percent.trim() : settings?.percent;
    const found = {
      percent: enabled && !isAutoPercent(percent),
      instruments: enabled && onlySome && chosen.length === 0,
    };
    setProblems(found);
    if (found.percent || found.instruments) return;
    setOutcome(null);
    if (!share) {
      // Never set up and staying off: nothing to save.
      setOutcome('saved');
      return;
    }
    setBusy(true);
    const { error } = await supabaseBrowser().rpc(rpc, {
      p_enabled: enabled,
      p_percent: share,
      // Null means every instrument.
      p_instruments: (onlySome && chosen.length > 0 ? chosen : null) as string[],
    });
    setBusy(false);
    if (error) {
      setOutcome(joinErrorKey(error));
      return;
    }
    setOutcome('saved');
    router.refresh();
  }

  return (
    <section aria-labelledby="auto-title" className="flex flex-col gap-3">
      <h2 id="auto-title" className="text-lg font-semibold">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="auto-body"
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-13 w-full pressable flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-card px-4 py-3 text-start"
        >
          <span className="me-auto min-w-0">{t('auto.title')}</span>
          <span
            className={cn(
              'rounded-full px-3 py-0.5 text-sm',
              settings?.enabled ? 'bg-profit/15 text-profit' : 'bg-muted text-muted-foreground',
            )}
          >
            {t(settings?.enabled ? 'auto.on' : 'auto.off')}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn('size-5 shrink-0 text-muted-foreground', open && 'rotate-180')}
          />
        </button>
      </h2>
      <div id="auto-body" hidden={!open} className="flex flex-col gap-3">
        <p className="text-muted-foreground">{t('auto.intro')}</p>
        {outcome &&
          (outcome === 'saved' ? (
            <Notice title={t('auto.saved')} />
          ) : (
            <Notice kind="error" title={t(`errors.${outcome}`)} />
          ))}
        <form
          className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5"
          onSubmit={submit}
          noValidate
        >
          <Checkbox
            label={t('auto.enabled')}
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <CodeField
            label={t('auto.percent')}
            hint={t('auto.percentHint')}
            inputMode="decimal"
            autoComplete="off"
            value={percent}
            onChange={(event) => setPercent(event.target.value)}
            {...(problems.percent && { error: t('auto.percentError') })}
          />
          <ChoiceGroup legend={t('auto.instruments')}>
            <Radio
              name="auto-instruments"
              label={t('auto.all')}
              checked={!onlySome}
              onChange={() => setOnlySome(false)}
            />
            <Radio
              name="auto-instruments"
              label={t('auto.some')}
              checked={onlySome}
              onChange={() => setOnlySome(true)}
            />
          </ChoiceGroup>
          {onlySome && (
            <div className="grid gap-x-4 sm:grid-cols-2">
              {instruments.map((key) => (
                <Checkbox
                  key={key}
                  label={key}
                  checked={chosen.includes(key)}
                  onChange={(event) =>
                    setChosen((current) =>
                      event.target.checked
                        ? [...current, key]
                        : current.filter((other) => other !== key),
                    )
                  }
                />
              ))}
            </div>
          )}
          {problems.instruments && <p className="text-sm text-destructive">{t('auto.pickOne')}</p>}
          <p className="text-sm text-muted-foreground">{rules ?? t('auto.rules')}</p>
          <div>
            <Button type="submit" busy={busy}>
              {t('auto.save')}
            </Button>
          </div>
        </form>
      </div>
    </section>
  );
}
