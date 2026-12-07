import { Trophy } from 'lucide-react';

import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('challenges');

export default async function Page({ params }: PageProps<'/[locale]/challenges'>) {
  const locale = await readLocale(params);

  return (
    <>
      <ComingSoon locale={locale} screen="challenges" copy="challenges" icon={Trophy} />
    </>
  );
}
