import type messages from '../../messages/ar.json';
import type { routing } from './routing';

// Makes a missing or misspelled message key a type error.
declare module 'next-intl' {
  interface AppConfig {
    Locale: (typeof routing.locales)[number];
    Messages: typeof messages;
  }
}
