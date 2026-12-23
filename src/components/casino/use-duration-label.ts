import { useLocale, useTranslations } from 'next-intl';

import { durationParts, minutesParts, type DurationPart } from '@/lib/casino/safety';

/** Durations ('P1D', 'permanent', or minutes) as words in the person's language, with plurals. */
export function useDurationLabel() {
  const t = useTranslations('casino.safety.duration');
  const locale = useLocale();
  const list = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' });
  const fromParts = (parts: DurationPart[]) =>
    list.format(
      // `#` would print the count in the locale's own digits (Arabic-Indic in Safari); the app
      // always shows Western digits, so the number is passed as plain text.
      parts.map(({ unit, count }) => t(unit, { count, n: String(count) })),
    );
  return {
    /** 'P1D' → "1 day"; 'permanent' (or anything unknown) → "permanently". */
    iso: (iso: string) => {
      const parts = durationParts(iso);
      return parts ? fromParts(parts) : t('permanent');
    },
    minutes: (total: number) => fromParts(minutesParts(total)),
  };
}
