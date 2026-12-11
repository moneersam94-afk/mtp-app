import { screenMetadata } from '@/components/shell/placeholder-screen';
import { TradingHeader } from '@/components/shell/trading-header';
import { MyTrading } from '@/components/trading/my-trading';
import { competitionParam } from '@/lib/competitions';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('demoTrading');

// Personal demo trading with virtual money (redesign step 9b-1): live prices, market orders
// priced on the server, and the person's positions. ?competition=<id> trades the account of
// a competition the person joined (step 9c-1).
export default async function Page({ params, searchParams }: PageProps<'/[locale]/demo/trading'>) {
  const locale = await readLocale(params);
  const competition = competitionParam((await searchParams).competition);

  return (
    <>
      <TradingHeader locale={locale} space="demo" current="demoTrading" />
      <MyTrading locale={locale} space="demo" competition={competition} />
    </>
  );
}
