import { LifeBuoy } from 'lucide-react';

import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('support');

export default async function Page({ params }: PageProps<'/[locale]/account/support'>) {
  const locale = await readLocale(params);

  return (
    <>
      <ComingSoon locale={locale} screen="support" copy="support" icon={LifeBuoy} />
    </>
  );
}
