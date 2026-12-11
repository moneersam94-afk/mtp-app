import { History } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { screens, tradingSections, type Screen, type Space } from '@/lib/navigation';
import { cn } from '@/lib/utils';

/**
 * The top of the Trading tab: its title, the results history (real space), and its two
 * sections, the manager's trades and the user's own trading.
 */
export async function TradingHeader({
  locale,
  space,
  current,
}: {
  locale: Locale;
  space: Space;
  current: Screen;
}) {
  const t = await getTranslations({ locale });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h1 className="text-xl font-semibold">{t('tabs.trading')}</h1>
        {space === 'real' && (
          <Link
            href={screens.results}
            className="inline-flex min-h-touch pressable items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-primary hover:bg-muted"
            data-testid="results-link"
          >
            <History aria-hidden="true" className="size-4 shrink-0" />
            {t('screens.results.title')}
          </Link>
        )}
      </div>
      <nav aria-label={t('shell.tradingSections')}>
        <ul className="flex flex-wrap rounded-xl bg-muted p-1">
          {tradingSections[space].map((screen) => {
            const active = screen === current;
            return (
              <li key={screen} className="flex flex-auto">
                <Link
                  // Each section is one of the screens above; typed routes need the literal.
                  href={screens[screen] as '/real/trades'}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-touch flex-1 pressable items-center justify-center rounded-lg px-3 text-center text-sm font-semibold',
                    active
                      ? 'bg-card text-foreground shadow-floating'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t(`screens.${screen}.tab`)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
