import { hasLocale, type Messages } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';

import ar from '../../messages/ar.json';
import en from '../../messages/en.json';

import { routing } from './routing';

const messages: Record<(typeof routing.locales)[number], Messages> = { ar, en };

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
  // UTC is the platform time. Task screens convert to the user's own zone explicitly.
  return { locale, messages: messages[locale], timeZone: 'UTC' };
});
