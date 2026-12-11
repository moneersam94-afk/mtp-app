import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { themeColors } from './theme-colors';

type Tokens = Record<string, string>;

const css = readFileSync('src/app/tokens.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Splits tokens.css into { media, selector, tokens } rules. */
function parseRules(
  source: string,
  media = '',
): { media: string; selector: string; tokens: Tokens }[] {
  const rules: { media: string; selector: string; tokens: Tokens }[] = [];
  let rest = source;
  for (;;) {
    const open = rest.indexOf('{');
    if (open < 0) return rules;
    const head = rest.slice(0, open).trim();
    let depth = 1;
    let end = open + 1;
    for (; depth > 0; end += 1) {
      if (rest[end] === '{') depth += 1;
      else if (rest[end] === '}') depth -= 1;
      else if (rest[end] === undefined) throw new Error('Unbalanced braces in tokens.css');
    }
    const body = rest.slice(open + 1, end - 1);
    if (head.startsWith('@media')) rules.push(...parseRules(body, head));
    else {
      const tokens = Object.fromEntries(
        [...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [
          name!,
          value!.trim(),
        ]),
      );
      rules.push({ media, selector: head, tokens });
    }
    rest = rest.slice(end);
  }
}

const rules = parseRules(css);

const modes = [
  { name: 'light', dark: false, more: false },
  { name: 'dark', dark: true, more: false },
  { name: 'light, more contrast', dark: false, more: true },
  { name: 'dark, more contrast', dark: true, more: true },
] as const;

function resolve(mode: (typeof modes)[number], space: 'demo' | 'real' | null): Tokens {
  const applies = (media: string) => !media.includes('contrast: more') || mode.more;
  // A rule may list several selectors (":root, [data-surface='casino']").
  const pick = (selector: string) =>
    rules.filter(
      (rule) =>
        rule.selector
          .split(',')
          .map((part) => part.trim())
          .includes(selector) && applies(rule.media),
    );
  const merged = Object.assign(
    {},
    ...[...pick(':root'), ...(space ? pick(`[data-space='${space}']`) : [])].map(
      ({ tokens }) => tokens,
    ),
  ) as Tokens;
  // Each token is light-dark(light, dark); data-theme only chooses which half applies.
  return Object.fromEntries(
    Object.entries(merged).map(([name, value]) => {
      const pair = /^light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)$/.exec(value);
      return [name, pair ? pair[mode.dark ? 2 : 1]! : value];
    }),
  );
}

function channels(hex: string): [number, number, number] {
  if (!/^#[0-9a-f]{6}$/.test(hex)) throw new Error(`Not an opaque hex color: ${hex}`);
  const linear = (start: number) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return [linear(1), linear(3), linear(5)];
}

function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = channels(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

// Machado et al. 2009, full severity, in linear RGB.
const vision = {
  protan: [
    0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998,
  ],
  deutan: [
    0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881,
  ],
  tritan: [
    1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039,
  ],
};

/** Perceived difference (OKLab x100) as someone with that color vision sees it. */
function difference(a: string, b: string, matrix: readonly number[]): number {
  const lab = (hex: string) => {
    const v = channels(hex);
    const row = (i: number) =>
      Math.min(1, Math.max(0, matrix[i]! * v[0] + matrix[i + 1]! * v[1] + matrix[i + 2]! * v[2]));
    const [r, g, bl] = [row(0), row(3), row(6)];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const [x, y] = [lab(a), lab(b)];
  return 100 * Math.hypot(...x.map((value, i) => value - y[i]!));
}

describe.each(modes)('$name', (mode) => {
  const surfaces = ['background', 'surface', 'raised', 'fill'] as const;
  // What the approved design promises, and what "more contrast" raises it to.
  const text = mode.more ? 7 : 4.5;
  const boundary = mode.more ? 4.5 : 3;

  it.each([null, 'demo', 'real'] as const)('every text is readable (space: %s)', (space) => {
    const t = resolve(mode, space);
    for (const surface of surfaces) {
      for (const color of ['text', 'text-secondary', 'space'] as const) {
        expect(contrast(t[color]!, t[surface]!), `${color} on ${surface}`).toBeGreaterThanOrEqual(
          text,
        );
      }
    }
    for (const surface of ['background', 'surface', 'raised'] as const) {
      for (const color of ['profit', 'loss'] as const) {
        expect(contrast(t[color]!, t[surface]!), `${color} on ${surface}`).toBeGreaterThanOrEqual(
          text,
        );
      }
      expect(contrast(t['control']!, t[surface]!), `control on ${surface}`).toBeGreaterThanOrEqual(
        boundary,
      );
    }
    expect(contrast(t['on-space']!, t['space']!), 'on-space').toBeGreaterThanOrEqual(text);
    expect(contrast(t['on-loss']!, t['loss']!), 'on-loss').toBeGreaterThanOrEqual(text);
  });

  it('the two spaces differ in every color vision', () => {
    const [demo, real] = [resolve(mode, 'demo')['space']!, resolve(mode, 'real')['space']!];
    for (const [name, matrix] of Object.entries(vision)) {
      expect(difference(demo, real, matrix), name).toBeGreaterThan(mode.more ? 9 : 18);
    }
  });

  it('profit, loss and the demo color are not confused', () => {
    const t = resolve(mode, 'demo');
    for (const [name, matrix] of Object.entries(vision)) {
      expect(difference(t['profit']!, t['loss']!, matrix), `profit/loss ${name}`).toBeGreaterThan(
        8,
      );
      expect(difference(t['loss']!, t['space']!, matrix), `loss/demo ${name}`).toBeGreaterThan(6);
    }
  });
});

describe('the approved values', () => {
  it.each([
    [0, 'demo', 'space', '#9a5b00'],
    [0, 'real', 'space', '#4f46e5'],
    [1, 'demo', 'space', '#ff9f0a'],
    [1, 'real', 'space', '#a09dff'],
    [0, null, 'profit', '#15803d'],
    [0, null, 'loss', '#8e1e3c'],
    [1, null, 'profit', '#30d158'],
    [1, null, 'loss', '#f36991'],
  ] as const)('mode %s, space %s: %s is %s', (mode, space, token, value) => {
    expect(resolve(modes[mode], space)[token]).toBe(value);
  });

  it('give the browser bars and the app icon the same colors', () => {
    expect(themeColors).toEqual({
      light: resolve(modes[0], null)['surface'],
      dark: resolve(modes[1], null)['surface'],
      background: resolve(modes[0], null)['background'],
    });
  });
});

describe('nothing outside the tokens', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .map((file) => path.join('src', file).replaceAll('\\', '/'))
    .filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\.|\.d\.ts$/.test(file))
    .filter((file) => !['src/app/tokens.css', 'src/design/theme-colors.ts'].includes(file))
    // A shared link's preview picture is drawn by a renderer that reads no CSS, so it styles
    // in place; its colors still come from theme-colors.ts (redesign step 8b-2).
    .filter((file) => file !== 'src/app/[locale]/(public)/certificate/[code]/image/route.tsx');

  const forbidden: Record<string, RegExp> = {
    'a literal color': /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\(/i,
    'a Tailwind palette color':
      /\b(?:bg|text|border|ring|fill|stroke|from|via|to|accent|outline|divide|decoration|shadow)-(?:black|white|(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3})\b/,
    'an inline style': /\bstyle=\{/,
    'a size outside the scale':
      /\b(?:text-(?:[3-9]xl)|rounded-(?:[a-z]{1,2}-)?(?:xs|[3-9]xl)|shadow-(?:2?xs|sm|md|lg|xl|2xl)|font-(?:thin|extralight|light|medium|bold|extrabold|black)|tracking-|leading-|backdrop-|blur-)/,
    'a gradient': /\bbg-(?:gradient|linear|radial|conic)|gradient\(/,
    'a physical direction':
      /(?<![\w-])-?(?:ml|mr|pl|pr|border-l|border-r|rounded-l|rounded-r|rounded-tl|rounded-tr|rounded-bl|rounded-br|left|right)-(?!\[)/,
  };

  // Square brackets put any value into a class. Only selectors and states may use them.
  const arbitrary = /(?<=[\s'"`:])-?[a-z][a-z-]*-\[[^\]]*\]/g;

  it('finds the files', () => expect(files.length).toBeGreaterThan(30));

  it.each(files)('%s', (file) => {
    const lines = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
      .split('\n');

    lines.forEach((line, index) => {
      const code = line.replace(/\/\/.*$/, '');
      for (const [name, pattern] of Object.entries(forbidden)) {
        if (file.endsWith('.css') && name !== 'a literal color' && name !== 'a gradient') continue;
        expect(pattern.test(code), `${file}:${index + 1} has ${name}: ${line.trim()}`).toBe(false);
      }
      if (file.endsWith('.tsx')) {
        const values = (code.match(arbitrary) ?? []).filter(
          (match) => !/^data-\[|^aria-\[/.test(match),
        );
        expect(values, `${file}:${index + 1} has an arbitrary value`).toEqual([]);
      }
    });
  });
});
