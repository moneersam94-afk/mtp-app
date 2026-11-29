import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { cn } from '@/lib/utils';

const css = readFileSync('src/app/globals.css', 'utf8');
const utilities = [...css.matchAll(/@utility ([\w-]+) \{/g)].map(([, name]) => name!);

describe('custom utilities', () => {
  it('are found', () => expect(utilities).toContain('tab-label'));

  // The class merger guesses what a class does from its name. A wrong guess makes a style
  // disappear silently, as once happened to the size of the tab labels.
  it.each(utilities)('%s survives being merged with any other class', (utility) => {
    const others = [
      'text-primary',
      'text-sm',
      'font-semibold',
      'p-4',
      'px-4',
      'bg-card',
      'border-t',
    ];
    for (const other of others) {
      expect(cn(utility, other).split(' ').sort()).toEqual([utility, other].sort());
      expect(cn(other, utility).split(' ').sort()).toEqual([utility, other].sort());
    }
  });
});

describe('the class merger', () => {
  it.each([
    ['text-sm', 'text-profit'],
    ['text-2xl', 'text-muted-foreground'],
    ['rounded-xl', 'rounded-t-2xl'],
    ['bg-card', 'border-input'],
  ])('keeps both %s and %s', (a, b) => {
    expect(cn(a, b)).toBe(`${a} ${b}`);
  });

  it.each([
    ['text-sm', 'text-lg'],
    ['bg-card', 'bg-popover'],
    ['text-profit', 'text-loss'],
    ['rounded-sm', 'rounded-xl'],
  ])('lets %s be replaced by %s', (a, b) => {
    expect(cn(a, b)).toBe(b);
  });
});
