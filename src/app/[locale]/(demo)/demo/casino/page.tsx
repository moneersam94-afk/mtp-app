import { Spade } from 'lucide-react';

import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('demoCasino');

export default async function Page({ params }: PageProps<'/[locale]/demo/casino'>) {
  const locale = await readLocale(params);

  return (
    <>
      <ComingSoon locale={locale} screen="demoCasino" copy="casino" icon={Spade} casino />
    </>
  );
}
