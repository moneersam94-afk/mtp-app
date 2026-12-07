import { Check, type LucideIcon } from 'lucide-react';
import { getMessages, getTranslations } from 'next-intl/server';

import type { Locale } from '@/i18n/routing';
import type { Screen } from '@/lib/navigation';
import { cn } from '@/lib/utils';

/** The texts under "soon" in messages/*.json. */
export type SoonCopy =
  | 'demoWallet'
  | 'demoTrades'
  | 'demoTrading'
  | 'realTrading'
  | 'casino'
  | 'academy'
  | 'challenges'
  | 'team'
  | 'results'
  | 'levels'
  | 'support';

/**
 * A screen whose own step comes later: what it will hold, said calmly, in the identity's
 * colors. The casino version wears gold on its night surface.
 */
export async function ComingSoon({
  locale,
  screen,
  copy,
  icon: Icon,
  heading = 'h1',
  casino = false,
}: {
  locale: Locale;
  screen: Screen;
  copy: SoonCopy;
  icon: LucideIcon;
  /** h2 when the screen already has its own title above. */
  heading?: 'h1' | 'h2';
  casino?: boolean;
}) {
  const [t, messages] = await Promise.all([getTranslations({ locale }), getMessages({ locale })]);
  // Read as they are: a screen may have no points (levels, support).
  const soon = messages.soon as Record<string, { points?: Record<string, string> }>;
  const points = Object.values(soon[copy]?.points ?? {});
  const Heading = heading;

  return (
    <section
      data-testid="coming-soon"
      className="flex rise-stagger flex-col items-center gap-5 py-6 text-center lg:py-10"
    >
      <span
        aria-hidden="true"
        className="hero-card inline-flex size-24 items-center justify-center rounded-2xl shadow-floating"
      >
        <Icon
          strokeWidth={1.5}
          className={cn('relative size-11', casino ? 'text-gold-shine' : 'text-on-hero')}
        />
      </span>
      <div className="flex flex-col items-center gap-2">
        <span
          className={cn(
            'rounded-full bg-muted px-3 py-0.5 text-sm font-semibold',
            casino ? 'text-gold' : 'text-primary',
          )}
        >
          {t('soon.badge')}
        </span>
        <Heading className="text-2xl font-semibold">{t(`screens.${screen}.title`)}</Heading>
        <p className="max-w-md text-muted-foreground">{t(`soon.${copy}.lead`)}</p>
      </div>
      {points.length > 0 && (
        <ul className="flex w-full max-w-md flex-col divide-y rounded-2xl bg-card px-4 text-start">
          {points.map((point) => (
            <li key={point} className="flex min-h-14 items-center gap-3 py-2">
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-muted',
                  casino ? 'text-gold' : 'text-primary',
                )}
              >
                <Check strokeWidth={2.5} className="size-4" />
              </span>
              <span>{point}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
