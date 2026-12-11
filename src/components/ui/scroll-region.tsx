'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A named box whose wide content scrolls sideways. While it can scroll it is a keyboard
 * stop, so the arrow keys move it; when everything fits, Tab passes it by. It starts as a
 * stop, so the content can be reached before the page runs.
 */
export function ScrollRegion({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(true);

  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const observer = new ResizeObserver(() => setScrolls(box.scrollWidth > box.clientWidth + 1));
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      role="region"
      aria-label={label}
      tabIndex={scrolls ? 0 : undefined}
      className={className}
    >
      {children}
    </div>
  );
}
