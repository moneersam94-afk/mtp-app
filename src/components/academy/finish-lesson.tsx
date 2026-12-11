'use client';

import { CircleCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { useRouter } from '@/i18n/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';

/** Marks the lesson finished, once. The database never undoes it. */
export function FinishLesson({ lessonId, done }: { lessonId: number; done: boolean }) {
  const t = useTranslations('academy.lesson');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (done) {
    return (
      <p className="flex items-center gap-2 font-semibold text-profit" data-testid="lesson-done">
        <CircleCheck aria-hidden="true" className="size-5 shrink-0" />
        {t('finished')}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {failed && <Notice kind="error" title={t('finishFailed')} />}
      <Button
        busy={busy}
        className="self-start"
        onClick={async () => {
          setBusy(true);
          setFailed(false);
          const { error } = await supabaseBrowser().rpc('save_lesson_progress', {
            p_lesson_id: lessonId,
            p_position_seconds: 0,
            p_completed: true,
          });
          setBusy(false);
          if (error) setFailed(true);
          else router.refresh();
        }}
      >
        <CircleCheck aria-hidden="true" className="size-5 shrink-0" />
        {t('finish')}
      </Button>
    </div>
  );
}
