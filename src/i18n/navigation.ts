import { createNavigation } from 'next-intl/navigation';

import { routing } from './routing';

// Always use these instead of next/link and next/navigation, so links keep the language.
export const { Link, usePathname, getPathname, useRouter, redirect } = createNavigation(routing);
