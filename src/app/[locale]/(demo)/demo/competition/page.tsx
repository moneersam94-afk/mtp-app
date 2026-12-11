import { CompetitionScreen } from '@/components/competition/competition-screen';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { TradingHeader } from '@/components/shell/trading-header';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('demoCompetition');

// The demo trading competition (redesign step 9c-1): virtual money, a board ranked by
// return, and real prizes paid after the admin reviews the results.
export default async function Page({ params }: PageProps<'/[locale]/demo/competition'>) {
  const locale = await readLocale(params);

  return (
    <>
      <TradingHeader locale={locale} space="demo" current="demoCompetition" />
      <CompetitionScreen locale={locale} />
    </>
  );
}
