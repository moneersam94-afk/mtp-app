import { Gauge } from 'lucide-react';

import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('levels');

export default async function Page({ params }: PageProps<'/[locale]/account/levels'>) {
  const locale = await readLocale(params);

  return (
    <>
      <ComingSoon locale={locale} screen="levels" copy="levels" icon={Gauge} />
    </>
  );
}
