'use client';

import { useLocale } from 'next-intl';
import { useEffect, useState } from 'react';

import { Avatar } from '@/components/account/avatar';
import { avatarUrl } from '@/lib/avatar';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { supabaseUrl } from '@/lib/supabase/env';

type Entry = { kind: string; username: string; avatar_path: string | null; happened_at: string };

/** How often an open page asks for the list again. */
const REFRESH_MS = 5 * 60 * 1000;

/** "5 minutes ago", in the page's language. */
export function timeAgo(iso: string, locale: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (minutes === 0) return format.format(0, 'second');
  if (minutes < 60) return format.format(-minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (hours < 24) return format.format(-hours, 'hour');
  return format.format(-Math.round(hours / 24), 'day');
}

/**
 * The latest sign-ups and starts with real money, for people who chose to appear (task
 * 1.13). Read in the browser so the page itself stays static and cacheable; nothing shows
 * while the list is empty or cannot be read.
 */
export function RecentActivity({
  labels,
}: {
  labels: { title: string; joined: string; wentReal: string };
}) {
  const locale = useLocale();
  const [entries, setEntries] = useState<Entry[]>([]);

  useEffect(() => {
    let live = true;
    async function load() {
      const { data, error } = await supabaseBrowser().rpc('get_recent_activity');
      if (live && !error && data) setEntries(data);
    }
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);

  if (entries.length === 0) return null;

  return (
    <section aria-labelledby="activity-title" className="bg-background px-4 pb-12 text-foreground">
      <div className="mx-auto flex max-w-5xl flex-col gap-3">
        <h2 id="activity-title" className="text-center text-sm text-muted-foreground">
          {labels.title}
        </h2>
        <ul className="flex flex-wrap justify-center gap-2" data-testid="recent-activity">
          {entries.map((entry) => (
            <li
              key={`${entry.kind}-${entry.username}-${entry.happened_at}`}
              className="flex min-h-11 items-center gap-2 rounded-full border border-border bg-card py-1 ps-1 pe-4 text-sm"
            >
              <Avatar
                username={entry.username}
                url={avatarUrl(supabaseUrl, entry.avatar_path)}
                size="md"
              />
              <span>
                <bdi dir="ltr" className="font-semibold">
                  @{entry.username}
                </bdi>{' '}
                {entry.kind === 'went_real' ? labels.wentReal : labels.joined}
              </span>
              <span className="text-muted-foreground">{timeAgo(entry.happened_at, locale)}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
