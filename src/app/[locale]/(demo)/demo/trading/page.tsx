import { screenMetadata } from '@/components/shell/placeholder-screen';
import { TradingHeader } from '@/components/shell/trading-header';
import { MyTrading } from '@/components/trading/my-trading';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('demoTrading');

// Personal demo trading with virtual money (redesign step 9b-1): live prices, market orders
// priced on the server, and the person's positions.
export default async function Page({ params }: PageProps<'/[locale]/demo/trading'>) {
  const locale = await readLocale(params);

  return (
    <>
      <TradingHeader locale={locale} space="demo" current="demoTrading" />
      <MyTrading locale={locale} space="demo" />
    </>
  );
}
