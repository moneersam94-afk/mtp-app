import { UsersRound } from 'lucide-react';

import { ComingSoon } from '@/components/shell/coming-soon';
import { screenMetadata } from '@/components/shell/placeholder-screen';
import { readLocale } from '@/lib/read-locale';

export const generateMetadata = screenMetadata('team');

export default async function Page({ params }: PageProps<'/[locale]/account/team'>) {
  const locale = await readLocale(params);

  return (
    <>
      <ComingSoon locale={locale} screen="team" copy="team" icon={UsersRound} />
    </>
  );
}
