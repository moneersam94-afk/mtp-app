'use client';

import {
  Bell,
  BellOff,
  CandlestickChart,
  CheckCheck,
  Crown,
  GraduationCap,
  LifeBuoy,
  Megaphone,
  ShieldCheck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState, Notice } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link, useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { NOTIFICATION_PAGE_SIZE, isNotificationCategory } from '@/lib/notifications';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { cn } from '@/lib/utils';

import { useNotificationText } from './notification-text';
import { NOTIFICATIONS_CHANGED, NOTIFICATIONS_READ } from './use-notification-changes';

/** Each category's icon; anything else gets the bell. */
const categoryIcon: Record<string, LucideIcon> = {
  security: ShieldCheck,
  money: Wallet,
  support: LifeBuoy,
  trades: CandlestickChart,
  team: Users,
  levels: Crown,
  academy: GraduationCap,
  announcements: Megaphone,
};

export type NotificationRow = {
  id: number;
  event: string;
  category: string;
  payload: unknown;
  createdAt: string;
  readAt: string | null;
};

function Item({
  row,
  onRead,
  busy,
}: {
  row: NotificationRow;
  onRead: (ids: number[]) => void;
  busy: boolean;
}) {
  const t = useTranslations('notifications');
  const locale = useLocale() as Locale;
  const { title, body, href } = useNotificationText(row.event, row.payload);
  const unread = !row.readAt;
  const Icon = categoryIcon[row.category] ?? Bell;

  return (
    <li
      data-testid="notification"
      data-event={row.event}
      data-read={unread ? 'false' : 'true'}
      className="flex flex-wrap gap-x-3 gap-y-1 py-4"
    >
      <span
        aria-hidden="true"
        className={cn(
          'relative inline-flex size-10 shrink-0 items-center justify-center rounded-xl',
          unread ? 'bg-tint/15 text-tint' : 'bg-muted text-muted-foreground',
        )}
      >
        <Icon className="size-5" />
        {unread && (
          <span className="absolute -end-0.5 -top-0.5 size-2.5 rounded-full bg-tint ring-2 ring-background" />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className={cn('wrap-anywhere', unread && 'font-semibold')}>
          {unread && <span className="sr-only">{t('center.unread')}: </span>}
          {title}
        </p>
        <p className="wrap-anywhere text-muted-foreground">{body}</p>
        <p className="text-sm text-muted-foreground">
          <LocalTime iso={row.createdAt} locale={locale} />
          {isNotificationCategory(row.category) && <> · {t(`categories.${row.category}`)}</>}
        </p>
      </div>
      {/* Under the text, not beside the icon: large text keeps the buttons on screen. */}
      {(href || unread) && (
        <div className="flex basis-full flex-wrap gap-2 pt-1 sm:ps-13">
          {href && (
            <Link
              // The admin area and the app share the center; the path is from a fixed list.
              href={href as '/real/wallet'}
              className={buttonStyles({ variant: 'secondary' })}
              onClick={() => unread && onRead([row.id])}
            >
              {t('center.open')}
            </Link>
          )}
          {unread && (
            <Button
              variant="plain"
              busy={busy}
              data-testid="mark-read"
              onClick={() => onRead([row.id])}
            >
              {t('center.markRead')}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * The notification center's list (task 1.10a). The first page comes from the server; older
 * pages load here. New notifications refresh the page as they arrive.
 */
export function NotificationList({
  initial,
  category,
}: {
  initial: NotificationRow[];
  category: string | null;
}) {
  const t = useTranslations('notifications.center');
  const router = useRouter();
  const [rows, setRows] = useState(initial);
  const [shown, setShown] = useState(initial);
  const [hasMore, setHasMore] = useState(initial.length === NOTIFICATION_PAGE_SIZE);
  const [busy, setBusy] = useState<'all' | 'more' | number | null>(null);
  const [failed, setFailed] = useState(false);

  // A refresh from the server replaces what is shown with the newest page.
  if (shown !== initial) {
    setShown(initial);
    setRows(initial);
    setHasMore(initial.length === NOTIFICATION_PAGE_SIZE);
  }

  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener(NOTIFICATIONS_CHANGED, refresh);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, refresh);
  }, [router]);

  async function markRead(ids: number[] | null) {
    setBusy(ids?.length === 1 ? ids[0]! : 'all');
    setFailed(false);
    const { error } = await supabaseBrowser().rpc(
      'mark_my_notifications_read',
      ids ? { p_ids: ids } : {},
    );
    setBusy(null);
    if (error) {
      setFailed(true);
      return;
    }
    const now = new Date().toISOString();
    setRows((current) =>
      current.map((row) =>
        !row.readAt && (!ids || ids.includes(row.id)) ? { ...row, readAt: now } : row,
      ),
    );
    // The bell reads its number again, then tells every screen, this list included, to
    // refresh once.
    window.dispatchEvent(new Event(NOTIFICATIONS_READ));
  }

  async function loadMore() {
    const last = rows.at(-1);
    if (!last) return;
    setBusy('more');
    setFailed(false);
    const { data, error } = await supabaseBrowser().rpc('get_my_notifications', {
      p_before: last.id,
      p_limit: NOTIFICATION_PAGE_SIZE,
      ...(category && { p_category: category }),
    });
    setBusy(null);
    if (error || !data) {
      setFailed(true);
      return;
    }
    setRows((current) => [
      ...current,
      ...data.map((row) => ({
        id: row.id,
        event: row.event,
        category: row.category,
        payload: row.payload,
        createdAt: row.created_at,
        readAt: row.read_at ?? null,
      })),
    ]);
    setHasMore(data.length === NOTIFICATION_PAGE_SIZE);
  }

  const anyUnread = rows.some((row) => !row.readAt);

  return (
    <div className="flex flex-col gap-3">
      {anyUnread && (
        <div>
          <Button
            variant="secondary"
            busy={busy === 'all'}
            data-testid="mark-all-read"
            onClick={() => markRead(null)}
          >
            <CheckCheck aria-hidden="true" className="size-4 shrink-0" />
            {t('markAll')}
          </Button>
        </div>
      )}
      {failed && <Notice kind="error" title={t('actionFailed')} />}
      {rows.length === 0 ? (
        <EmptyState icon={BellOff} title={t('emptyTitle')} text={t('emptyText')} />
      ) : (
        <ul data-testid="notification-list" className="divide-y rounded-xl bg-card px-4">
          {rows.map((row) => (
            <Item key={row.id} row={row} busy={busy === row.id} onRead={markRead} />
          ))}
        </ul>
      )}
      {hasMore && (
        <div>
          <Button variant="secondary" busy={busy === 'more'} onClick={loadMore}>
            {t('more')}
          </Button>
        </div>
      )}
      <p className="sr-only">{t('live')}</p>
    </div>
  );
}
