import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import type { Screen } from '@/lib/navigation';
import { readLocale } from '@/lib/read-locale';

type Props = { params: Promise<{ locale: string }> };

export function screenMetadata(screen: Screen) {
  return async function generateMetadata({ params }: Props): Promise<Metadata> {
    const t = await getTranslations({ locale: await readLocale(params), namespace: 'screens' });
    return { title: t(`${screen}.title`) };
  };
}

/** Stands in for a screen until its own task builds it. */
export async function PlaceholderScreen({ screen, params }: Props & { screen: Screen }) {
  const t = await getTranslations({ locale: await readLocale(params) });

  return (
    <>
      <h1 className="text-2xl font-semibold">{t(`screens.${screen}.title`)}</h1>
      <p className="text-muted-foreground">{t('placeholder.text')}</p>
    </>
  );
}
