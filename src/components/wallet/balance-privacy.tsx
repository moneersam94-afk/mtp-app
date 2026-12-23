'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useSyncExternalStore, type ReactNode } from 'react';

/**
 * "Hide balances" (redesign step 4): a choice kept on this device only. The numbers are
 * replaced, not blurred, so a screen reader does not read them either.
 */
const KEY = 'hide-balances';
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function readHidden(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

function writeHidden(hidden: boolean) {
  try {
    localStorage.setItem(KEY, hidden ? '1' : '0');
  } catch {
    // Private mode without storage: the choice lasts until the page is left.
  }
  listeners.forEach((listener) => listener());
}

/** Shown on the server and on the first paint; the stored choice applies once the page runs. */
function useHidden(): boolean {
  return useSyncExternalStore(subscribe, readHidden, () => false);
}

export function HideBalancesButton({ hide, show }: { hide: string; show: string }) {
  const hidden = useHidden();
  const Icon = hidden ? EyeOff : Eye;
  return (
    <button
      type="button"
      aria-pressed={hidden}
      aria-label={hidden ? show : hide}
      onClick={() => writeHidden(!hidden)}
      data-testid="hide-balances"
      className="inline-flex size-touch shrink-0 pressable items-center justify-center rounded-full text-on-hero-secondary hover:bg-on-hero/15 hover:text-on-hero"
    >
      <Icon aria-hidden="true" className="size-5" />
    </button>
  );
}

/** A number that the "hide balances" choice replaces with dots. */
export function Masked({ children, label }: { children: ReactNode; label: string }) {
  const hidden = useHidden();
  if (!hidden) return children;
  return (
    <span>
      <span aria-hidden="true">••••</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Something drawn from the balances, such as the trend line, that the choice removes. */
export function ShownWithBalances({ children }: { children: ReactNode }) {
  return useHidden() ? null : children;
}
