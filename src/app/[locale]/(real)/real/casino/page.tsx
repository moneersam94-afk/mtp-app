import { Spade } from 'lucide-react';

import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('realCasino');

export default async function Page({ params }: PageProps<'/[locale]/real/casino'>) {
  const locale = await readLocale(params);

  return (
    <>
      <ComingSoon locale={locale} screen="realCasino" copy="casino" icon={Spade} casino />
    </>
  );
}
