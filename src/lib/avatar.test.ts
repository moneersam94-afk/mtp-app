import { describe, expect, it } from 'vitest';

import { avatarPath, avatarUrl, centreSquare, checkSource, MAX_SOURCE_BYTES } from './avatar';

describe('a profile picture', () => {
  it('takes JPEG, PNG or WebP up to 5 MB', () => {
    expect(checkSource({ type: 'image/jpeg', size: 1000 })).toBeNull();
    expect(checkSource({ type: 'image/png', size: MAX_SOURCE_BYTES })).toBeNull();
    expect(checkSource({ type: 'image/webp', size: 10 })).toBeNull();
    expect(checkSource({ type: 'image/png', size: MAX_SOURCE_BYTES + 1 })).toBe('size');
    expect(checkSource({ type: 'image/gif', size: 10 })).toBe('type');
    expect(checkSource({ type: 'application/pdf', size: 10 })).toBe('type');
  });

  it('is cut to the largest centred square', () => {
    expect(centreSquare(400, 300)).toEqual({ x: 50, y: 0, side: 300 });
    expect(centreSquare(300, 401)).toEqual({ x: 0, y: 50, side: 300 });
    expect(centreSquare(512, 512)).toEqual({ x: 0, y: 0, side: 512 });
  });

  it('goes into the user’s folder under a random name, as WebP or JPEG', () => {
    expect(avatarPath('u1', 'f1', 'image/webp')).toBe('u1/f1.webp');
    expect(avatarPath('u1', 'f1', 'image/jpeg')).toBe('u1/f1.jpg');
    expect(avatarPath('u1', 'f1', 'image/png')).toBe('u1/f1.jpg');
  });

  it('is read from the public address of the bucket', () => {
    expect(avatarUrl('https://x.supabase.co', 'u1/f1.webp')).toBe(
      'https://x.supabase.co/storage/v1/object/public/avatars/u1/f1.webp',
    );
    expect(avatarUrl('https://x.supabase.co', null)).toBeNull();
  });
});
