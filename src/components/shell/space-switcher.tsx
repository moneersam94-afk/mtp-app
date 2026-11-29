import { useTranslations } from 'next-intl';

import { Link } from '@/i18n/navigation';
import { spaces, type Space } from '@/lib/navigation';
import { cn } from '@/lib/utils';

const paths: Record<Space, '/demo' | '/real'> = { demo: '/demo', real: '/real' };

export function SpaceSwitcher({ space, area }: { space: Space; area: 'space' | 'account' }) {
  const t = useTranslations('spaces');

  return (
    <nav aria-label={t('switcher')}>
      <ul className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
        {spaces.map((item) => (
          <li key={item} className="flex-1 lg:flex-none">
            <Link
              href={paths[item]}
              // "page" would be wrong on deeper screens; "true" means "inside this space".
              aria-current={item === space && area === 'space' ? 'true' : undefined}
              className={cn(
                'flex min-h-11 items-center justify-center rounded-md px-3 text-center font-medium lg:whitespace-nowrap',
                item === space
                  ? 'bg-background text-foreground ring-1 ring-foreground/30'
                  : 'text-foreground/80 hover:text-foreground active:bg-border',
              )}
            >
              {t(item)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
