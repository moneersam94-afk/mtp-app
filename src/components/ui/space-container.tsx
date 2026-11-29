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
  className,
  children,
}: {
  space: Space;
  className?: string;
  children: ReactNode;
}) {
  const [element, setElement] = useState<HTMLElement | null>(null);

  return (
    <div data-space={space} className={className}>
      <Container value={element}>{children}</Container>
      <div ref={setElement} />
    </div>
  );
}
