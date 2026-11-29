import { expect, test } from '@playwright/test';

test('tells search engines to stay away outside production', async ({ request }) => {
  for (const path of ['/', '/does-not-exist']) {
    const response = await request.get(path);
    expect(response.headers()['x-robots-tag'], path).toBe('noindex, nofollow');
  }
});
