'use client';

import { ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';

import { buttonStyles } from '@/components/ui/button-styles';
import { useRouter } from '@/i18n/navigation';
import { videoFor } from '@/lib/academy';
import { supabaseBrowser } from '@/lib/supabase/browser';

// How often the browser's own player reports where it is, in seconds.
const SAVE_EVERY = 15;

/**
 * Plays a lesson's video from whatever host its link points to (see videoFor). The browser's
 * own player resumes where the subscriber stopped and marks the lesson finished at the end;
 * hosted players cannot report that, so the lesson has its own "finished" button too.
 */
export function VideoPlayer({
  lessonId,
  url,
  title,
  startAt,
  done,
}: {
  lessonId: number;
  url: string | null;
  title: string;
  startAt: number;
  done: boolean;
}) {
  const t = useTranslations('academy.lesson');
  const router = useRouter();
  const video = videoFor(url);
  const element = useRef<HTMLVideoElement>(null);
  const lastSaved = useRef(startAt);

  useEffect(() => {
    const player = element.current;
    if (!player || startAt <= 0) return;
    const seek = () => {
      if (startAt < player.duration - 5) player.currentTime = startAt;
    };
    if (player.readyState >= 1) seek();
    else player.addEventListener('loadedmetadata', seek, { once: true });
  }, [startAt]);

  function save(position: number, completed: boolean) {
    lastSaved.current = position;
    return supabaseBrowser().rpc('save_lesson_progress', {
      p_lesson_id: lessonId,
      p_position_seconds: Math.max(0, Math.min(86400, Math.floor(position))),
      p_completed: completed,
    });
  }

  if (!video) {
    return (
      <div className="flex aspect-video items-center justify-center rounded-2xl bg-muted p-6 text-center text-muted-foreground">
        {t('noVideo')}
      </div>
    );
  }
  if (video.kind === 'embed') {
    return (
      <iframe
        src={video.src}
        title={title}
        className="aspect-video w-full rounded-2xl bg-muted"
        allow="encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        loading="lazy"
      />
    );
  }
  if (video.kind === 'file') {
    return (
      // Captions come with the video host (step 8c); the summary below carries the text.
      <video
        ref={element}
        src={video.src}
        controls
        preload="metadata"
        className="aspect-video w-full rounded-2xl bg-muted"
        onTimeUpdate={(event) => {
          const now = event.currentTarget.currentTime;
          if (Math.abs(now - lastSaved.current) >= SAVE_EVERY) void save(now, false);
        }}
        onPause={(event) => void save(event.currentTarget.currentTime, false)}
        onEnded={async (event) => {
          await save(event.currentTarget.currentTime, true);
          if (!done) router.refresh();
        }}
      />
    );
  }
  return (
    <div className="flex aspect-video flex-col items-center justify-center gap-3 rounded-2xl bg-muted p-6 text-center">
      <p className="text-muted-foreground">{t('externalVideo')}</p>
      <a
        href={video.href}
        target="_blank"
        rel="noopener noreferrer"
        className={buttonStyles({ variant: 'secondary' })}
      >
        <ExternalLink aria-hidden="true" className="size-5 shrink-0 rtl:-scale-x-100" />
        {t('openVideo')}
      </a>
    </div>
  );
}
