import { expect, it } from 'vitest';

import { isDesignPageAvailable } from './design-page';

it.each([
  ['local', true],
  ['staging', true],
  ['production', false],
  ['', false],
  ['Production', false],
  [undefined, false],
])('the design page in %s: %s', (environment, available) => {
  expect(isDesignPageAvailable(environment)).toBe(available);
});
