'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';

import type { Space } from '@/lib/navigation';

const Container = createContext<HTMLElement | null>(null);

/**
 * Where dialogs and menus are attached. By default they would land outside the space and
 * lose its color, so a confirmation for real money would look neutral.
 */
export const useSpaceContainer = () => useContext(Container);

export function SpaceContainer({
  space,
  surface,
  className,
  children,
}: {
  space: Space;
  /** The casino's night surface (src/app/tokens.css); dialogs inside it keep it too. */
  surface?: 'casino';
  className?: string;
  children: ReactNode;
}) {
  const [element, setElement] = useState<HTMLElement | null>(null);

  return (
    <div data-space={space} data-surface={surface} className={className}>
      <Container value={element}>{children}</Container>
      <div ref={setElement} />
    </div>
  );
}
