import { describe, expect, it } from 'vitest';

import { timeAgo } from './recent-activity';

describe('timeAgo', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  it('counts minutes, then hours, then days', () => {
    expect(timeAgo('2026-12-22T11:55:00Z', 'en', now)).toBe('5 minutes ago');
    expect(timeAgo('2026-12-22T09:00:00Z', 'en', now)).toBe('3 hours ago');
    expect(timeAgo('2026-12-20T12:00:00Z', 'en', now)).toBe('2 days ago');
  });
  it('says now for this minute, and never a time in the future', () => {
    expect(timeAgo('2026-12-22T12:00:00Z', 'en', now)).toBe('now');
    expect(timeAgo('2026-12-22T12:03:00Z', 'en', now)).toBe('now');
  });
  it('speaks Arabic on the Arabic page', () => {
    expect(timeAgo('2026-12-22T11:55:00Z', 'ar', now)).toContain('5');
  });
});
