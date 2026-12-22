'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';

import { cn } from '@/lib/utils';

import { themeStorageKey } from './theme-script';

const choices = [
  { value: 'auto', Icon: Monitor },
  { value: 'light', Icon: Sun },
  { value: 'dark', Icon: Moon },
] as const;

type Choice = (typeof choices)[number]['value'];

// Every switch on the page re-reads the choice when one of them changes it.
const themeChangeEvent = 'k4t-theme-change';

function subscribe(onChange: () => void) {
  window.addEventListener(themeChangeEvent, onChange);
  return () => window.removeEventListener(themeChangeEvent, onChange);
}

/** The page itself holds the choice: theme-script sets it before the first paint. */
function readChoice(): Choice {
  const stored = document.documentElement.dataset.theme;
  return stored === 'light' || stored === 'dark' ? stored : 'auto';
}

/** The server cannot know the device's choice; the switch shows it right after hydration. */
function readServerChoice(): Choice {
  return 'auto';
}

function applyChoice(value: Choice) {
  const root = document.documentElement;
  try {
    if (value === 'auto') delete root.dataset.theme;
    else root.dataset.theme = value;
    // "auto" is stored too: with nothing stored the page is dark.
    localStorage.setItem(themeStorageKey, value);
  } catch {
    // Private mode: the choice lasts until the page is closed.
  }
  window.dispatchEvent(new Event(themeChangeEvent));
}

/** Dark by default; auto follows the system. The choice stays on this device; the account copy comes later. */
export function ThemeSwitch({ className }: { className?: string }) {
  const t = useTranslations('theme');
  const choice = useSyncExternalStore(subscribe, readChoice, readServerChoice);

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
          onClick={() => applyChoice(value)}
          className="inline-flex min-h-11 pressable items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-muted-foreground aria-checked:bg-card aria-checked:text-foreground aria-checked:shadow-floating"
        >
          <Icon aria-hidden="true" className="size-4" />
          {t(value)}
        </button>
      ))}
    </div>
  );
}
