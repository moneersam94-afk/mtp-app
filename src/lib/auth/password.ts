/**
 * The password rules (task 1.9e, approved by the owner): at least 12 characters, and the
 * passwords everyone tries first are refused. Supabase Auth checks the length again on the
 * server (minimum_password_length); the list of common passwords is checked here only, so
 * it is a help for the person, not a security boundary. The leaked-password check of
 * Supabase Auth comes with the Pro plan.
 */
export const MIN_PASSWORD_LENGTH = 12;

/** Supabase Auth refuses longer passwords: bcrypt reads only the first 72 bytes. */
export const MAX_PASSWORD_BYTES = 72;

export type PasswordProblem = 'short' | 'long' | 'common' | 'email';

// Words that, with digits or symbols around them, make most guessed passwords.
const COMMON_WORDS = new Set([
  'password',
  'passwort',
  'passw0rd',
  'mypassword',
  'qwerty',
  'qwertyuiop',
  'asdfgh',
  'asdfghjkl',
  'zxcvbnm',
  'qazwsx',
  'qazwsxedc',
  'qazwsxedcrfv',
  'welcome',
  'letmein',
  'admin',
  'administrator',
  'iloveyou',
  'monkey',
  'dragon',
  'football',
  'baseball',
  'soccer',
  'sunshine',
  'princess',
  'superman',
  'batman',
  'master',
  'shadow',
  'michael',
  'charlie',
  'trustno',
  'changeme',
  'secret',
  'login',
  'abc',
  'abcdef',
  'test',
  'testing',
  'user',
  'guest',
  'hello',
  'freedom',
  'whatever',
  'computer',
  'internet',
  'starwars',
  'pokemon',
  'bismillah',
  'allah',
  'mohammed',
  'muhammad',
  'ahmed',
]);

// Rows that people type along: a password made of one stretch of these is guessed first.
const RUNS = [
  'abcdefghijklmnopqrstuvwxyz',
  '0123456789',
  'qwertyuiopasdfghjklzxcvbnm',
  '1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p',
  '1q2w3e4r5t6y7u8i9o0p',
  'qazwsxedcrfvtgbyhnujmikolp',
];

const LEET: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
  '!': 'i',
};

const unleet = (value: string) => value.replace(/[013457@$!]/g, (c) => LEET[c] ?? c);

/** True when the text is one piece repeated: "abcabcabcabc", "1212121212". */
function isRepeated(value: string): boolean {
  for (let size = 1; size <= value.length / 2; size += 1) {
    if (value.length % size === 0 && value.slice(0, size).repeat(value.length / size) === value) {
      return true;
    }
  }
  return false;
}

/** True when the text is one stretch of a keyboard row or of the alphabet, either way. */
function isRun(value: string): boolean {
  return RUNS.some((run) => {
    // Three times round, so a stretch may wrap past the end: "890123456789".
    const looped = run.repeat(3);
    return looped.includes(value) || [...looped].reverse().join('').includes(value);
  });
}

/** A common word, a keyboard stretch, or one of them repeated: "passwordpassword". */
function isCommonWord(word: string): boolean {
  if (word === '') return false;
  if (word.length >= 4 && isRun(word)) return true;
  return [...COMMON_WORDS].some(
    (common) =>
      word.length % common.length === 0 && common.repeat(word.length / common.length) === word,
  );
}

/** What makes the password unacceptable, or null when it is acceptable. */
export function passwordProblem(password: string, email = ''): PasswordProblem | null {
  if ([...password].length < MIN_PASSWORD_LENGTH) return 'short';
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) return 'long';

  const compact = password.toLowerCase().normalize('NFKC').replace(/\s+/g, '');
  if (new Set(compact).size <= 2 || isRepeated(compact) || isRun(compact)) return 'common';

  // No letters at all: refused when the digits are a stretch or a repetition, or absent.
  const digits = compact.replace(/\D/g, '');
  const core = compact.replace(/^\P{L}+|\P{L}+$/gu, '');
  if (core === '' && (digits === '' || isRun(digits) || isRepeated(digits))) return 'common';

  // The letters between the digits and symbols: "Password123!" is "password".
  if ([core, unleet(core), unleet(compact)].some(isCommonWord)) return 'common';

  // The address, or its name before the @, with only digits and symbols around it.
  const address = email.trim().toLowerCase();
  const name = address.split('@')[0] ?? '';
  if (name.length >= 4 && (core === name || unleet(core) === name || compact.includes(address))) {
    return 'email';
  }
  return null;
}
