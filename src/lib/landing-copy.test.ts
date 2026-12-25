import { describe, expect, it } from 'vitest';

import ar from '../../messages/ar.json';
import en from '../../messages/en.json';

// The landing page must never promise a return (CLAUDE.md 0b). The risk line, the FAQ and
// the risks page do name the idea, to deny it: those exact sentences are removed before the
// scan.
const denials = [
  'لا توجد عوائد مضمونة',
  'هل الأرباح مضمونة؟',
  'لا توجد أرباح أو نسب ثابتة أو مضمونة',
  'Returns are never guaranteed',
  'Are profits guaranteed?',
  'No guaranteed profit',
  'There are no fixed or guaranteed returns',
];

const promises: Record<'ar' | 'en', RegExp> = {
  ar: /(?:ربح|أرباح|أرباحًا|عائد|عوائد|عائدًا|دخل)\s+(?:مضمون|مؤكد|ثابت)|(?:نسبة|نسب|عوائد|أرباح)\s+(?:ثابتة|مضمونة|مؤكدة)|(?:بلا|بدون|دون)\s+(?:أي\s+)?مخاطر(?!ة\s+بمالك)/,
  en: /guaranteed\s+(?:profit|return|income|gain)|(?:profit|return|income|gain)s?\s+(?:are\s+|is\s+)?guaranteed|risk-free\s+(?:profit|return|income|gain)|fixed\s+(?:return|profit|rate|income)|sure\s+(?:profit|win)/i,
};

function leaves(node: object): string[] {
  return Object.values(node).flatMap((value): string[] =>
    typeof value === 'object' && value !== null ? leaves(value) : [String(value)],
  );
}

function offences(texts: string[], language: 'ar' | 'en') {
  return texts.filter((text) =>
    promises[language].test(denials.reduce((rest, phrase) => rest.replaceAll(phrase, ''), text)),
  );
}

describe('landing copy', () => {
  it.each([
    ['ar', ar.landing],
    ['en', en.landing],
  ] as const)('promises no return in %s', (language, landing) => {
    expect(offences(leaves(landing), language)).toEqual([]);
  });

  it('the scan catches a promise but lets the denials through', () => {
    expect(offences(['ربح مضمون كل أسبوع', 'عائد ثابت شهريًا'], 'ar')).toHaveLength(2);
    expect(offences(['Guaranteed profit weekly', 'A fixed return of 5%'], 'en')).toHaveLength(2);
    expect(offences(denials, 'ar')).toEqual([]);
    expect(offences(denials, 'en')).toEqual([]);
  });
});
