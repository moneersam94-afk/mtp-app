import { ChartCandlestick } from 'lucide-react';

import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { TradingHeader } from '@/components/shell/trading-header';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('demoTrading');

export default async function Page({ params }: PageProps<'/[locale]/demo/trading'>) {
  const locale = await readLocale(params);

  return (
    <>
      <TradingHeader locale={locale} space="demo" current="demoTrading" />
      <ComingSoon
        locale={locale}
        screen="demoTrading"
        copy="demoTrading"
        icon={ChartCandlestick}
        heading="h2"
      />
    </>
  );
}
