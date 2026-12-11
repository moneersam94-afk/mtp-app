import { Check, CircleAlert } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import type { Locale } from '@/i18n/routing';
import type { KycStatus } from '@/lib/kyc';
import { cn } from '@/lib/utils';

type Step = 'send' | 'review' | 'verified';
type State = 'done' | 'current' | 'failed' | 'next';

/** Where each status leaves the three steps. A refusal sends the account back to sending. */
function statesOf(status: KycStatus): Record<Step, State> {
  switch (status) {
    case 'in_review':
      return { send: 'done', review: 'current', verified: 'next' };
    case 'approved':
      return { send: 'done', review: 'done', verified: 'done' };
    case 'rejected':
    case 'revoked':
      return { send: 'current', review: 'failed', verified: 'next' };
    default:
      return { send: 'current', review: 'next', verified: 'next' };
  }
}

/**
 * The way to a verified identity in three steps, the current one marked (redesign step 10).
 * Each step says its state in words too, for screen readers and without color.
 */
export async function IdentitySteps({ locale, status }: { locale: Locale; status: KycStatus }) {
  const t = await getTranslations({ locale, namespace: 'identity' });
  const states = statesOf(status);
  const steps: Step[] = ['send', 'review', 'verified'];

  return (
    <section
      aria-labelledby="identity-steps-title"
      className="flex flex-col gap-4 rounded-2xl bg-card p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="identity-steps-title" className="text-lg font-semibold">
          {t('statusLabel')}
        </h2>
        <span
          className={cn(
            'font-semibold',
            status === 'approved' && 'text-primary',
            (status === 'rejected' || status === 'revoked') && 'text-destructive',
          )}
          data-testid="identity-status"
          data-status={status}
        >
          {t(`status.${status}`)}
        </span>
      </div>
      <ol className="flex flex-col gap-3 sm:flex-row sm:gap-2">
        {steps.map((step, index) => {
          const state = states[step];
          return (
            <li
              key={step}
              aria-current={state === 'current' ? 'step' : undefined}
              className="flex flex-1 items-center gap-3 sm:flex-col sm:items-start sm:gap-2"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex size-9 shrink-0 items-center justify-center rounded-full font-semibold tabular-nums',
                  state === 'done' && 'bg-tint text-on-tint',
                  state === 'current' && 'bg-primary/10 text-primary ring-2 ring-primary',
                  state === 'failed' && 'bg-destructive/10 text-destructive',
                  state === 'next' && 'bg-muted text-muted-foreground',
                )}
              >
                {state === 'done' ? (
                  <Check className="size-5" />
                ) : state === 'failed' ? (
                  <CircleAlert className="size-5" />
                ) : (
                  index + 1
                )}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className={cn('font-semibold', state === 'next' && 'text-muted-foreground')}>
                  {t(`steps.${step}`)}
                </span>
                <span className="text-sm text-muted-foreground">{t(`steps.states.${state}`)}</span>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="text-sm text-muted-foreground">{t('steps.unlocks')}</p>
    </section>
  );
}
