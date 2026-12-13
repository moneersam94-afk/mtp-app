import { getTranslations } from 'next-intl/server';

import {
  LevelHero,
  LevelLadder,
  LevelRulesCard,
  TeamRankLink,
} from '@/components/levels/level-sections';
import type { LevelRow, LevelRules } from '@/components/levels/levels';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import type { TradingLimits } from '@/components/trades/types';
import { Notice } from '@/components/ui/display';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

export const generateMetadata = screenMetadata('levels');

// Read only. The account's level, quota, fee and limit come from get_my_trading_limits, the
// same function the join uses; the ladder and its rules come straight from the settings.
export default async function Page({ params }: PageProps<'/[locale]/account/levels'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale });
  const supabase = await supabaseServer();

  const [limitsResult, tableResult, rulesResult, teamResult] = await Promise.all([
    supabase.rpc('get_my_trading_limits'),
    supabase.rpc('get_level_table'),
    supabase.rpc('get_level_rules'),
    supabase.rpc('get_my_team'),
  ]);
  const limits = limitsResult.data?.[0] as TradingLimits | undefined;
  const table = (tableResult.data ?? []) as LevelRow[];
  const rules = rulesResult.data?.[0] as LevelRules | undefined;
  const failed = limitsResult.error || tableResult.error || rulesResult.error || !limits;

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('screens.levels.title')}</h1>
        <p className="text-muted-foreground">{t('levelsPage.lead')}</p>
      </div>
      {failed ? (
        <Notice kind="error" title={t('levelsPage.error')} />
      ) : (
        <div className="flex rise-stagger flex-col gap-6">
          <div className="flex flex-col gap-3">
            <LevelHero locale={locale} limits={limits} />
            <p data-testid="level-engine-note" className="px-1 text-sm text-muted-foreground">
              {t('levelsPage.engineNote')}
            </p>
          </div>
          <LevelLadder locale={locale} table={table} current={limits.level} />
          {rules && <LevelRulesCard locale={locale} rules={rules} />}
          <TeamRankLink locale={locale} rank={teamResult.data?.[0]?.team_rank ?? null} />
        </div>
      )}
    </>
  );
}
