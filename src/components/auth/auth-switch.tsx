import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { SIGN_IN_PATH, SIGN_UP_PATH } from '@/lib/auth/paths';
import { cn } from '@/lib/utils';

/** "Sign in / Create account" above the form; the page asked for stays after the switch. */
export async function AuthSwitch({
  locale,
  current,
  next,
}: {
  locale: Locale;
  current: 'sign-in' | 'sign-up';
  next: string;
}) {
  const t = await getTranslations({ locale, namespace: 'auth' });
  const items = [
    { key: 'sign-in', path: SIGN_IN_PATH, label: t('signIn.title') },
    { key: 'sign-up', path: SIGN_UP_PATH, label: t('signUp.title') },
  ] as const;

  return (
    <nav aria-label={t('switchLabel')}>
      <ul className="flex rounded-full bg-muted p-1">
        {items.map(({ key, path, label }) => {
          const active = key === current;
          return (
            <li key={key} className="min-w-0 flex-1">
              <Link
                href={{ pathname: path, query: { next } }}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-h-touch pressable items-center justify-center rounded-full px-3 text-center font-semibold wrap-anywhere',
                  active
                    ? 'bg-card text-foreground shadow-floating'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
