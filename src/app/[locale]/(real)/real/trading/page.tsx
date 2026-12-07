import { ChartCandlestick } from 'lucide-react';

import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { TradingHeader } from '@/components/shell/trading-header';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('realTrading');

export default async function Page({ params }: PageProps<'/[locale]/real/trading'>) {
  const locale = await readLocale(params);

  return (
    <>
      <TradingHeader locale={locale} space="real" current="realTrading" />
      <ComingSoon
        locale={locale}
        screen="realTrading"
        copy="realTrading"
        icon={ChartCandlestick}
        heading="h2"
      />
    </>
  );
}
