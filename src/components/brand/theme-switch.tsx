'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { cn } from '@/lib/utils';

import { themeStorageKey } from './theme-script';

const choices = [
  { value: 'auto', Icon: Monitor },
  { value: 'light', Icon: Sun },
  { value: 'dark', Icon: Moon },
] as const;

type Choice = (typeof choices)[number]['value'];

/** Auto follows the system. The choice stays on this device; the account copy comes later. */
export function ThemeSwitch({ className }: { className?: string }) {
  const t = useTranslations('theme');
  const [choice, setChoice] = useState<Choice>('auto');

  useEffect(() => {
    const stored = document.documentElement.dataset.theme;
    if (stored === 'light' || stored === 'dark') setChoice(stored);
  }, []);

  function pick(value: Choice) {
    setChoice(value);
    const root = document.documentElement;
    try {
      if (value === 'auto') {
        delete root.dataset.theme;
        localStorage.removeItem(themeStorageKey);
      } else {
        root.dataset.theme = value;
        localStorage.setItem(themeStorageKey, value);
      }
    } catch {
      // Private mode: the choice lasts until the page is closed.
    }
  }

  return (
    <div
      role="radiogroup"
      aria-label={t('label')}
      className={cn('inline-flex rounded-full bg-muted p-1', className)}
    >
      {choices.map(({ value, Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={choice === value}
          onClick={() => pick(value)}
          className="inline-flex min-h-11 pressable items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-muted-foreground aria-checked:bg-card aria-checked:text-foreground aria-checked:shadow-floating"
        >
          <Icon aria-hidden="true" className="size-4" />
          {t(value)}
        </button>
      ))}
    </div>
  );
}
