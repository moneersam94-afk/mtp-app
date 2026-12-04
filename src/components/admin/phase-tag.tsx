import { useTranslations } from 'next-intl';

import { Tag } from '@/components/ui/display';

const phases = [
  'scheduled',
  'accepting',
  'entry_closed',
  'executed',
  'closed',
  'cancelled',
] as const;
type Phase = (typeof phases)[number];

/** Where a trade stands, in words. */
export function PhaseTag({ phase }: { phase: string }) {
  const t = useTranslations('admin.trades.phases');
  const known = (phases as readonly string[]).includes(phase);
  return <Tag>{known ? t(phase as Phase) : phase}</Tag>;
}
