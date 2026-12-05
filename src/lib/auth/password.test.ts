import { describe, expect, it } from 'vitest';

import { MIN_PASSWORD_LENGTH, passwordProblem } from './password';

describe('passwordProblem', () => {
  it('accepts a long password of its own', () => {
    expect(passwordProblem('correct horse battery staple')).toBeNull();
    expect(passwordProblem('Tom!83920571x')).toBeNull();
    expect(passwordProblem('كلمة سر طويلة جدا')).toBeNull();
    expect(passwordProblem('839205718364')).toBeNull();
  });

  it(`needs at least ${MIN_PASSWORD_LENGTH} characters, counted as a person counts them`, () => {
    expect(passwordProblem('a'.repeat(5) + 'Xy9!z1')).toBe('short');
    expect(passwordProblem('sh0rt-pass!')).toBe('short');
    // Arabic letters are two bytes each but one character.
    expect(passwordProblem('بسمةخضراءطيبة')).toBeNull();
  });

  it('refuses what Supabase Auth would refuse as too long', () => {
    expect(passwordProblem('x'.repeat(36) + 'y'.repeat(37))).toBe('long');
    expect(passwordProblem('ب'.repeat(37))).toBe('long');
  });

  it.each([
    'password1234',
    'Password123!',
    'P@ssw0rd2024',
    'passwordpassword',
    'qwertyuiop12',
    '123456789012',
    '098765432109',
    '111111111111',
    'abababababab',
    'abcdefghijkl',
    '1q2w3e4r5t6y',
    'qazwsxedcrfv',
    'iloveyou2024',
    'Welcome@2025',
    '!@#$%^&*()_+',
    '121212121212',
  ])('refuses the common password %s', (password) => {
    expect(passwordProblem(password)).toBe('common');
  });

  it('refuses the email address or its name', () => {
    expect(passwordProblem('sara.ahmed99!', 'Sara.Ahmed@example.com')).toBe('email');
    expect(passwordProblem('sara.ahmed@example.com', 'sara.ahmed@example.com')).toBe('email');
    expect(passwordProblem('sara.ahmed-garden-house', 'sara.ahmed@example.com')).toBeNull();
    // A name too short to matter is not checked.
    expect(passwordProblem('bob123456789!', 'bob@example.com')).toBeNull();
  });
});
