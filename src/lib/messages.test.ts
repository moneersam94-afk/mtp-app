import { describe, expect, it } from 'vitest';

import ar from '../../messages/ar.json';
import en from '../../messages/en.json';

function leaves(node: object, prefix = ''): [string, unknown][] {
  return Object.entries(node).flatMap(([key, value]): [string, unknown][] =>
    typeof value === 'object' && value !== null
      ? leaves(value, `${prefix}${key}.`)
      : [[`${prefix}${key}`, value]],
  );
}

function sortedKeys(messages: object): string[] {
  return leaves(messages)
    .map(([key]) => key)
    .sort();
}

describe('messages', () => {
  it('has the same keys in Arabic and English', () => {
    expect(sortedKeys(ar)).toEqual(sortedKeys(en));
  });

  it.each([
    ['ar', ar],
    ['en', en],
  ])('has no empty text in %s', (_locale, messages) => {
    for (const [key, value] of leaves(messages)) {
      expect(value, key).toEqual(expect.stringMatching(/\S/));
    }
  });

  it('uses Western digits only', () => {
    for (const [key, value] of [...leaves(ar), ...leaves(en)]) {
      expect(String(value), key).not.toMatch(/[٠-٩۰-۹]/);
    }
  });
});
