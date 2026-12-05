/**
 * Profile pictures (task 1.9c). The browser cuts the picture square and draws it again at
 * AVATAR_SIZE, which drops the hidden data a photo carries (EXIF, with the place it was
 * taken). The bucket takes WebP, or JPEG from browsers that cannot write WebP (Safari).
 */

export const AVATAR_BUCKET = 'avatars';
export const AVATAR_SIZE = 512;
export const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
export const SOURCE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type SourceProblem = 'type' | 'size';

/** Whether the chosen file can become a picture. */
export function checkSource(file: { type: string; size: number }): SourceProblem | null {
  if (!(SOURCE_TYPES as readonly string[]).includes(file.type)) return 'type';
  if (file.size > MAX_SOURCE_BYTES) return 'size';
  return null;
}

/** The largest centred square of a picture. */
export function centreSquare(width: number, height: number) {
  const side = Math.min(width, height);
  return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), side };
}

/** Where an encoded picture goes: the user's folder, a random name. */
export function avatarPath(userId: string, id: string, type: string): string {
  return `${userId}/${id}.${type === 'image/webp' ? 'webp' : 'jpg'}`;
}

/** The public address of a picture in the bucket. */
export function avatarUrl(supabaseUrl: string, path: string | null | undefined): string | null {
  if (!path) return null;
  return `${supabaseUrl}/storage/v1/object/public/${AVATAR_BUCKET}/${path
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
}
