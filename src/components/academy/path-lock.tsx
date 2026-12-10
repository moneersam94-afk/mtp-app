import { Lock } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { titleOf, type UnlockLevel } from '@/lib/academy';

type Ref = { id: number; title_ar: string; title_en: string };

/** Why a path is closed and what opens it: a level, the path before it, or either. */
export async function PathLock({
  locale,
  level,
  after,
}: {
  locale: Locale;
  level: string | null;
  after: Ref | null;
}) {
  const t = await getTranslations({ locale, namespace: 'academy' });
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-muted p-4" data-testid="path-lock">
      <p className="flex items-center gap-2 font-semibold">
        <Lock aria-hidden="true" className="size-5 shrink-0" />
        {t('locked.title')}
      </p>
      <p className="text-muted-foreground">
        {t('locked.text', {
          rule: level && after ? 'both' : level ? 'level' : 'after',
          level: level ? t(`levels.${level as UnlockLevel}`) : '',
          after: after ? titleOf(after, locale) : '',
        })}
      </p>
      {level && (
        <Link
          href="/account/levels"
          className="inline-flex min-h-touch items-center self-start text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          {t('locked.levels')}
        </Link>
      )}
    </div>
  );
}
