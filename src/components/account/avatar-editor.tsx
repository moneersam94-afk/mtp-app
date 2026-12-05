'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import { Avatar } from '@/components/account/avatar';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { useRouter } from '@/i18n/navigation';
import {
  AVATAR_BUCKET,
  AVATAR_SIZE,
  avatarPath,
  centreSquare,
  checkSource,
  SOURCE_TYPES,
} from '@/lib/avatar';
import { supabaseBrowser } from '@/lib/supabase/browser';

type Problem = 'type' | 'size' | 'read' | 'generic';

const toBlob = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));

/**
 * Cuts the largest centred square and draws it again at AVATAR_SIZE. Drawing keeps only the
 * pixels: the photo's hidden data (EXIF, with the place it was taken) is left behind.
 */
async function encode(file: File): Promise<Blob | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  const { x, y, side } = centreSquare(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const context = canvas.getContext('2d');
  if (!context) return null;
  // A white ground under the picture's pixels (not a screen color), so a transparent PNG
  // does not turn black as a JPEG.
  context.fillStyle = 'white';
  context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, x, y, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  bitmap.close();
  // Browsers that cannot write WebP (Safari) hand back a PNG instead: JPEG then.
  const webp = await toBlob(canvas, 'image/webp');
  if (webp?.type === 'image/webp') return webp;
  return toBlob(canvas, 'image/jpeg');
}

/**
 * The account's picture (task 1.9c). It goes to the user's own folder in the public bucket
 * under a new random name, then the database is told to use it, then the old file goes.
 */
export function AvatarEditor({
  userId,
  username,
  path,
  url,
}: {
  userId: string;
  username: string | null;
  path: string | null;
  url: string | null;
}) {
  const t = useTranslations('profile.picture');
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [done, setDone] = useState<'saved' | 'removed' | null>(null);
  // The file in use. The page sends it, but only after its refresh; until then the last
  // upload or removal here is the truth, so a quick second change acts on the right file.
  const [current, setCurrent] = useState(path);
  const [sent, setSent] = useState(path);
  if (path !== sent) {
    setSent(path);
    setCurrent(path);
  }

  async function use(file: File) {
    setProblem(null);
    setDone(null);
    const source = checkSource(file);
    if (source) {
      setProblem(source);
      return;
    }
    setBusy('upload');
    const blob = await encode(file);
    if (!blob) {
      setBusy(null);
      setProblem('read');
      return;
    }
    const supabase = supabaseBrowser();
    const storage = supabase.storage.from(AVATAR_BUCKET);
    const next = avatarPath(userId, crypto.randomUUID(), blob.type);
    const { error: uploadError } = await storage.upload(next, blob, {
      contentType: blob.type,
      // A new name for every picture, so a copy kept by a browser is never stale.
      cacheControl: '31536000',
      upsert: false,
    });
    if (uploadError) {
      setBusy(null);
      setProblem('generic');
      return;
    }
    const { error } = await supabase.rpc('set_my_avatar', { p_path: next });
    if (error) {
      await storage.remove([next]);
      setBusy(null);
      setProblem('generic');
      return;
    }
    if (current) await storage.remove([current]);
    setCurrent(next);
    setBusy(null);
    setDone('saved');
    router.refresh();
  }

  async function remove() {
    const old = current;
    if (!old) return;
    setProblem(null);
    setDone(null);
    setBusy('remove');
    const supabase = supabaseBrowser();
    // The database takes null to mean "no picture"; the generated type lists text only.
    const { error } = await supabase.rpc('set_my_avatar', { p_path: null as unknown as string });
    if (error) {
      setBusy(null);
      setProblem('generic');
      return;
    }
    await supabase.storage.from(AVATAR_BUCKET).remove([old]);
    setCurrent(null);
    setBusy(null);
    setDone('removed');
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar username={username} url={url} size="lg" />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            busy={busy === 'upload'}
            onClick={() => input.current?.click()}
            data-testid="avatar-choose"
          >
            {t('choose')}
          </Button>
          {current && (
            <Button
              variant="secondary"
              busy={busy === 'remove'}
              onClick={remove}
              data-testid="avatar-remove"
            >
              {t('remove')}
            </Button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept={SOURCE_TYPES.join(',')}
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="avatar-file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Cleared, so choosing the same file again still counts as a choice.
            event.target.value = '';
            if (file) void use(file);
          }}
        />
      </div>
      <p className="text-sm text-muted-foreground">{t('hint')}</p>
      {problem && <Notice kind="error" title={t(`errors.${problem}`)} />}
      {done && <Notice title={t(done)} />}
    </div>
  );
}
