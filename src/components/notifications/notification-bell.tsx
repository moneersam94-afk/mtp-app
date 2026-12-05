'use client';

import { Bell } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Link, usePathname } from '@/i18n/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';

import {
  NOTIFICATIONS_CHANGED,
  NOTIFICATIONS_READ,
  useNotificationChanges,
} from './use-notification-changes';

/** The bell in the top bar. Its number follows the database live (task 1.10a). */
export function NotificationBell({
  userId,
  initialUnread,
  className,
}: {
  userId: string;
  initialUnread: number;
  className?: string;
}) {
  const t = useTranslations('notifications.bell');
  const current = usePathname().startsWith('/account/notifications');
  const [unread, setUnread] = useState(initialUnread);
  // A new server render (after a refresh) brings a newer count.
  const [rendered, setRendered] = useState(initialUnread);
  if (rendered !== initialUnread) {
    setRendered(initialUnread);
    setUnread(initialUnread);
  }

  // Answers can come back out of order: only the newest question may set the number.
  const asked = useRef(0);
  const refresh = useCallback(async () => {
    const question = ++asked.current;
    const { data, error } = await supabaseBrowser().rpc('get_my_unread_count');
    if (question === asked.current && !error && typeof data === 'number') setUnread(data);
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
  }, []);
  useNotificationChanges(userId, refresh);
  useEffect(() => {
    const onRead = () => void refresh();
    window.addEventListener(NOTIFICATIONS_READ, onRead);
    return () => window.removeEventListener(NOTIFICATIONS_READ, onRead);
  }, [refresh]);

  return (
    <Link
      href="/account/notifications"
      className={className}
      aria-current={current ? 'page' : undefined}
      aria-label={`${t('label')}, ${t('unread', { count: unread })}`}
      data-testid="notification-bell"
    >
      <span className="relative inline-flex">
        <Bell aria-hidden="true" className="size-5" />
        {unread > 0 && (
          <span
            aria-hidden="true"
            data-testid="unread-count"
            className="absolute -end-2.5 -top-2 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-xs font-semibold text-destructive-foreground tabular-nums"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </span>
    </Link>
  );
}
