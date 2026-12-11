'use client';

import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { publishState, type AcademyKind } from '@/lib/academy';
import { localInputToIso } from '@/lib/admin/trades';
import { supabaseBrowser } from '@/lib/supabase/browser';

import { OutcomeNotice, useAction } from './trade-actions';

type Action = 'publish' | 'unpublish' | 'move_up' | 'move_down' | 'delete';

/**
 * What the admin can do to one item: publish it now or at a set time, take it back to draft,
 * move it among its siblings, or delete it while nothing is under it. Units have no state of
 * their own: they show with their course.
 */
export function AcademyItemActions({
  kind,
  id,
  title,
  publishedAt,
  first,
  last,
  empty,
}: {
  kind: AcademyKind;
  id: number;
  title: string;
  publishedAt?: string | null;
  first: boolean;
  last: boolean;
  /** Nothing under it and nobody's progress: it can be deleted. */
  empty: boolean;
}) {
  const t = useTranslations('admin.academy.actions');
  const action = useAction();
  const [scheduling, setScheduling] = useState(false);
  const [when, setWhen] = useState('');
  const [whenError, setWhenError] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const state = kind === 'unit' ? null : publishState(publishedAt);

  function call(name: Action, at: string | null = null) {
    return action.run(
      (requestId) =>
        supabaseBrowser().rpc('admin_academy_action', {
          p_kind: kind,
          p_id: id,
          p_action: name,
          // Null publishes now.
          p_publish_at: at as string,
          p_request_id: requestId,
        }),
      () => t(`done.${name}`),
    );
  }

  async function schedule() {
    const iso = localInputToIso(when);
    const valid = iso !== null && new Date(iso).getTime() > Date.now();
    setWhenError(!valid);
    if (!valid) return;
    if (await call('publish', iso)) setScheduling(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <OutcomeNotice outcome={action.outcome} />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          disabled={first || action.busy}
          aria-label={t('moveUp', { title })}
          onClick={() => call('move_up')}
        >
          <ArrowUp aria-hidden="true" className="size-5 shrink-0" />
        </Button>
        <Button
          variant="secondary"
          disabled={last || action.busy}
          aria-label={t('moveDown', { title })}
          onClick={() => call('move_down')}
        >
          <ArrowDown aria-hidden="true" className="size-5 shrink-0" />
        </Button>
        {state !== null && state !== 'published' && (
          <Button variant="secondary" busy={action.busy} onClick={() => call('publish')}>
            {t('publishNow')}
          </Button>
        )}
        {state === 'draft' && !scheduling && (
          <Button variant="plain" onClick={() => setScheduling(true)}>
            {t('schedule')}
          </Button>
        )}
        {state !== null && state !== 'draft' && (
          <Button variant="secondary" busy={action.busy} onClick={() => call('unpublish')}>
            {t('unpublish')}
          </Button>
        )}
        {empty &&
          (confirmDelete ? (
            <Button variant="destructive" busy={action.busy} onClick={() => call('delete')}>
              {t('confirmDelete')}
            </Button>
          ) : (
            <Button variant="plain" onClick={() => setConfirmDelete(true)}>
              <Trash2 aria-hidden="true" className="size-5 shrink-0" />
              {t('delete')}
            </Button>
          ))}
      </div>
      {scheduling && (
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            type="datetime-local"
            label={t('when')}
            value={when}
            onChange={(event) => setWhen(event.target.value)}
            {...(whenError && { error: t('whenError') })}
          />
          <Button busy={action.busy} onClick={schedule}>
            {t('confirmSchedule')}
          </Button>
        </div>
      )}
    </div>
  );
}
