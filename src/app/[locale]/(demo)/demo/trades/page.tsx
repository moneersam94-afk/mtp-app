import { Ticket } from 'lucide-react';

import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { TradingHeader } from '@/components/shell/trading-header';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('demoTrades');

export default async function Page({ params }: PageProps<'/[locale]/demo/trades'>) {
  const locale = await readLocale(params);

  return (
    <>
      <TradingHeader locale={locale} space="demo" current="demoTrades" />
      <ComingSoon
        locale={locale}
        screen="demoTrades"
        copy="demoTrades"
        icon={Ticket}
        heading="h2"
      />
    </>
  );
}
