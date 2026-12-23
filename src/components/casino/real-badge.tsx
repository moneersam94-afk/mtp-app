import { Banknote } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { SpaceBadge } from '@/components/ui/display';

/** Always on top of a real-money casino screen: this is not play money. */
export function RealBadge() {
  const t = useTranslations('casino.real');
  return (
    <SpaceBadge
      data-testid="casino-real-badge"
      className="inline-flex w-fit items-center gap-1 rounded-full px-3 py-0.5 text-xs"
    >
      <Banknote aria-hidden="true" className="size-4" />
      {t('badge')}
    </SpaceBadge>
  );
}
