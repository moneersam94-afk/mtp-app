import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import type { Screen } from '@/lib/navigation';
import { readLocale } from '@/lib/read-locale';

type Props = { params: Promise<{ locale: string }> };

/** The browser tab's title for a screen, from its entry in messages/*.json. */
export function screenMetadata(screen: Screen) {
  return async function generateMetadata({ params }: Props): Promise<Metadata> {
    const t = await getTranslations({ locale: await readLocale(params), namespace: 'screens' });
    return { title: t(`${screen}.title`) };
  };
}
