import { GraduationCap } from 'lucide-react';

import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('academy');

export default async function Page({ params }: PageProps<'/[locale]/academy'>) {
  const locale = await readLocale(params);

  return (
    <>
      <ComingSoon locale={locale} screen="academy" copy="academy" icon={GraduationCap} />
    </>
  );
}
