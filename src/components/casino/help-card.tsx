import { ExternalLink, LifeBuoy } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { casinoHelp } from '@/lib/casino/help';

/** Free outside services for anyone whose gambling worries them (rules L5). */
export function HelpCard() {
  const t = useTranslations('casino.safety.help');
  return (
    <section
      aria-labelledby="casino-help-title"
      data-testid="casino-help"
      className="flex flex-col gap-4 rounded-2xl bg-card p-4 sm:p-5"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-gold"
        >
          <LifeBuoy className="size-5" />
        </span>
        <h2 id="casino-help-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
      </div>
      <p className="text-muted-foreground">{t('text')}</p>
      <ul className="flex flex-col gap-3">
        {casinoHelp.map((item) => (
          <li key={item.key}>
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 font-semibold underline underline-offset-4"
            >
              {t(`items.${item.key}.name`)}
              <ExternalLink aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />
              <span className="sr-only">{t('opensNewTab')}</span>
            </a>
            <p className="text-sm text-muted-foreground">{t(`items.${item.key}.text`)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
