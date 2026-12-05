import { useTranslations } from 'next-intl';

import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

const pages = [
  { href: '/admin/withdrawals', key: 'queue' },
  { href: '/admin/withdrawals/addresses', key: 'addresses' },
  { href: '/admin/withdrawals/controls', key: 'controls' },
] as const;

/** The three withdrawal screens, the current one marked. */
export function WithdrawalNav({ current }: { current: (typeof pages)[number]['key'] }) {
  const t = useTranslations('admin.withdrawals');
  return (
    <nav aria-label={t('title')} className="flex flex-wrap gap-1">
      {pages.map((page) => (
        <Link
          key={page.key}
          href={page.href}
          aria-current={page.key === current ? 'page' : undefined}
          className={cn(
            'inline-flex min-h-11 pressable items-center rounded-md px-3 hover:bg-muted',
            page.key === current && 'bg-muted font-semibold',
          )}
        >
          {t(`nav.${page.key}`)}
        </Link>
      ))}
    </nav>
  );
}
