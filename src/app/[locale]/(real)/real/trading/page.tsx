import { screenMetadata } from '@/components/shell/placeholder-screen';
import { TradingHeader } from '@/components/shell/trading-header';
import { MyTrading } from '@/components/trading/my-trading';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('realTrading');

// Design only (redesign step 5a): live prices and the ticket, with execution locked.
export default async function Page({ params }: PageProps<'/[locale]/real/trading'>) {
  const locale = await readLocale(params);

  return (
    <>
      <TradingHeader locale={locale} space="real" current="realTrading" />
      <MyTrading locale={locale} space="real" />
    </>
  );
}
