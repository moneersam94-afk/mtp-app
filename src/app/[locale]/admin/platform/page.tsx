import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { PlatformSwitchForm } from '@/components/admin/platform-actions';
import { Notice, Tag } from '@/components/ui/display';
import { loadPlatformSwitches } from '@/lib/admin/platform';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/platform'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('platform.title') };
}

// The emergency stop, maintenance and the withdrawal pause (admin powers, part 7).
export default async function Page({ params }: PageProps<'/[locale]/admin/platform'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.platform' });
  const { switches, failed } = await loadPlatformSwitches();

  return (
    <>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-muted-foreground">{t('lead')}</p>
      {failed && <Notice kind="error" title={t('loadFailed')} />}
      <ul className="flex flex-col gap-3">
        {switches.map((s) => (
          <li key={s.name} className="flex flex-col gap-1 rounded-2xl bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{t(`switches.${s.name}.title`)}</h2>
              <Tag>
                <span data-testid={`switch-${s.name}`}>{s.on ? t('on') : t('off')}</span>
              </Tag>
            </div>
            <p className="text-sm text-muted-foreground">{t(`switches.${s.name}.explain`)}</p>
          </li>
        ))}
      </ul>
      <section
        aria-labelledby="switch-title"
        className="flex flex-col gap-3 rounded-2xl bg-card p-5"
      >
        <h2 id="switch-title" className="text-lg font-semibold">
          {t('change')}
        </h2>
        <PlatformSwitchForm switches={switches} />
      </section>
    </>
  );
}
