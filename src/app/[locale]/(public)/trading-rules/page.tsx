import { getTranslations } from 'next-intl/server';
import { Notice } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import type { Disclosure } from '@/lib/house';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

export default async function TradingRules({ params }: PageProps<'/[locale]/trading-rules'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'trading.house' });
  const { data, error } = await (await supabaseServer()).rpc('get_published_house_rules');
  const rules = data as Disclosure | null;
  return (
    <>
      <h1 className="text-2xl font-semibold">{t('rules')}</h1>
      {error ? (
        <Notice kind="error" title={t('loadError')} />
      ) : rules ? (
        <article className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">{t('version', { version: rules.version })}</h2>
          <LocalTime iso={rules.published_at} locale={locale} />
          <p className="wrap-anywhere whitespace-pre-wrap">
            {rules[locale === 'ar' ? 'body_ar' : 'body_en']}
          </p>
        </article>
      ) : (
        <Notice title={t('unpublished')} />
      )}
    </>
  );
}
