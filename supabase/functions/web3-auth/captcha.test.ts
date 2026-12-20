import { describe, expect, it } from 'vitest';
import {
  acceptedTurnstileResult,
  permitsTurnstileSecret,
  TURNSTILE_TEST_SECRET,
} from './captcha.ts';

describe('Web3 Turnstile environment', () => {
  const hosted = 'https://king4trade.com';
  const response = { success: true, hostname: 'king4trade.com', action: 'web3-login' };
  const otherSecret = 'mock-hosted-secret';

  it('never accepts the dummy testing secret on a hosted origin', () => {
    expect(permitsTurnstileSecret(hosted, TURNSTILE_TEST_SECRET)).toBe(false);
    expect(acceptedTurnstileResult(response, hosted, TURNSTILE_TEST_SECRET)).toBe(false);
    expect(
      acceptedTurnstileResult({ success: true }, 'http://localhost:3100', TURNSTILE_TEST_SECRET),
    ).toBe(true);
    expect(
      acceptedTurnstileResult({ success: true }, 'http://127.0.0.1:3000', TURNSTILE_TEST_SECRET),
    ).toBe(true);
  });
  it('requires the real widget result, hostname and action', () => {
    expect(acceptedTurnstileResult(response, hosted, otherSecret)).toBe(true);
    expect(acceptedTurnstileResult({ ...response, success: false }, hosted, otherSecret)).toBe(
      false,
    );
    expect(
      acceptedTurnstileResult({ ...response, hostname: 'other.example' }, hosted, otherSecret),
    ).toBe(false);
    expect(acceptedTurnstileResult({ ...response, action: 'sign-up' }, hosted, otherSecret)).toBe(
      false,
    );
  });
});
