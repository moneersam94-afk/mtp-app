'use client';

import { useEffect } from 'react';

import type { Space } from '@/lib/navigation';
import { rememberPreference, SPACE_COOKIE } from '@/lib/preferences';

/**
 * Runs only when the space is really shown. Doing this in the proxy would also record
 * spaces that were merely prefetched by a visible link.
 */
export function RememberSpace({ space }: { space: Space }) {
  useEffect(() => rememberPreference(SPACE_COOKIE, space), [space]);
  return null;
}
