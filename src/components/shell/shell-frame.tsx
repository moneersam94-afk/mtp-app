'use client';

import type { ReactNode } from 'react';

import { SpaceContainer } from '@/components/ui/space-container';
import { usePathname } from '@/i18n/navigation';
import { isCasino, type Space } from '@/lib/navigation';

/**
 * The colored frame of every screen. The casino turns the whole frame to its night surface,
 * the top bar and the tab bar included, whatever the app's light or dark mode.
 */
export function ShellFrame({ space, children }: { space: Space; children: ReactNode }) {
  const casino = isCasino(usePathname());

  return (
    <SpaceContainer
      space={space}
      {...(casino && { surface: 'casino' as const })}
      className="flex min-h-dvh flex-col bg-background text-foreground lg:flex-row"
    >
      {children}
    </SpaceContainer>
  );
}
