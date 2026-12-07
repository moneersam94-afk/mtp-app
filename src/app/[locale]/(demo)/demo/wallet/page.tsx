import { WalletCards } from 'lucide-react';

import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('demoWallet');

export default async function Page({ params }: PageProps<'/[locale]/demo/wallet'>) {
  const locale = await readLocale(params);

  return (
    <>
      <ComingSoon locale={locale} screen="demoWallet" copy="demoWallet" icon={WalletCards} />
    </>
  );
}
