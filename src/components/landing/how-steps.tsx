'use client';

import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

import { Crown } from './crown';

type Step = { id: string; title: string; text: string };

/**
 * "How it works": the crown stays in place (sticky, so the page scrolls as usual) while the
 * three steps pass by. The step in the middle of the screen lights its candle. The steps are
 * real text in the page whether or not the script runs; with reduced motion the crown stays lit
 * and the steps are plain stacked cards.
 */
export function HowSteps({ title, steps }: { title: string; steps: readonly Step[] }) {
  const [active, setActive] = useState(0);
  const items = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(items.current.indexOf(entry.target as HTMLLIElement));
        }
      },
      // A thin band across the middle of the screen.
      { rootMargin: '-45% 0px -45% 0px' },
    );
    items.current.forEach((item) => item && observer.observe(item));
    return () => observer.disconnect();
  }, []);

  const lit = steps.map((_, index) => index === active);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-16">
      <h2 id="how-title" className="text-center display-title text-balance">
        {title}
      </h2>
      <div className="mt-8 grid gap-8 md:grid-cols-2 md:gap-16">
        <div>
          <div className="sticky top-16 z-10 flex justify-center rounded-2xl py-2 motion-reduce:static max-md:glass md:top-28">
            <Crown lit={lit} className="size-24 md:size-80" />
          </div>
        </div>
        <ol className="flex flex-col gap-6">
          {steps.map((step, index) => (
            <li
              key={step.id}
              ref={(node) => {
                items.current[index] = node;
              }}
              className="flex items-center motion-reduce:min-h-0 md:min-h-160"
            >
              <div
                className={cn(
                  'flex w-full max-w-md flex-col gap-4 rounded-2xl p-6 transition-opacity duration-300 motion-reduce:opacity-100 motion-reduce:transition-none max-md:glass-edge max-md:glass md:p-0',
                  index === active ? 'opacity-100' : 'opacity-50',
                )}
              >
                <span
                  aria-hidden="true"
                  className="inline-flex size-9 items-center justify-center rounded-full bg-muted text-sm font-semibold text-gold"
                >
                  {index + 1}
                </span>
                <h3 className="display-title text-balance">{step.title}</h3>
                <p className="text-xl text-pretty text-muted-foreground">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
