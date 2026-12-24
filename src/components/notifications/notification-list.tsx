'use client';

import {
  Bell,
  BellOff,
  CandlestickChart,
  Check,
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
import { useEffect, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { EmptyState, Notice } from '@/components/ui/display';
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

const noSubscription = () => () => {};

/** True in the browser, false on the server: days and clock times follow the reader's zone. */
function useInBrowser() {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

const pad = (value: number) => String(value).padStart(2, '0');

/** The calendar day of a moment: the reader's own in the browser, UTC on the server. */
function dayOf(iso: string, local: boolean) {
  const date = new Date(iso);
  return local
    ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    : iso.slice(0, 10);
}

function Item({
  row,
  onRead,
  busy,
  local,
}: {
  row: NotificationRow;
  onRead: (ids: number[]) => void;
  busy: boolean;
  local: boolean;
}) {
  const t = useTranslations('notifications');
  const locale = useLocale() as Locale;
  const { title, body, href } = useNotificationText(row.event, row.payload);
  const unread = !row.readAt;
  const Icon = categoryIcon[row.category] ?? Bell;
  const clock = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
    timeStyle: 'short',
    ...(!local && { timeZone: 'UTC' }),
  }).format(new Date(row.createdAt));

  const content = (
    <>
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
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className={cn('wrap-anywhere', unread && 'font-semibold')}>
          {unread && <span className="sr-only">{t('center.unread')}: </span>}
          {title}
        </span>
        <span className="wrap-anywhere text-muted-foreground">{body}</span>
        <span className="text-sm text-muted-foreground">
          <time dateTime={row.createdAt}>{clock}</time>
          {isNotificationCategory(row.category) && <> · {t(`categories.${row.category}`)}</>}
        </span>
      </span>
    </>
  );

  return (
    <li
      data-testid="notification"
      data-event={row.event}
      data-read={unread ? 'false' : 'true'}
      className="flex items-start gap-1"
    >
      {/* The whole notification opens what it is about, and opening it marks it read. */}
      {href ? (
        <Link
          // The admin area and the app share the center; the path is from a fixed list.
          href={href as '/real/wallet'}
          className="flex min-w-0 flex-1 pressable items-start gap-3 rounded-xl px-2 py-3 hover:bg-muted"
          onClick={() => unread && onRead([row.id])}
        >
          {content}
        </Link>
      ) : (
        <div className="flex min-w-0 flex-1 items-start gap-3 px-2 py-3">{content}</div>
      )}
      {unread && (
        <Button
          variant="plain"
          busy={busy}
          title={t('center.markRead')}
          data-testid="mark-read"
          className="mt-2 size-11 min-h-11 shrink-0 px-0 py-0"
          onClick={() => onRead([row.id])}
        >
          {!busy && <Check aria-hidden="true" className="size-5" />}
          <span className="sr-only">{t('center.markRead')}</span>
        </Button>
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
  const locale = useLocale() as Locale;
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
  const local = useInBrowser();
  // Newest first, grouped by the day each arrived.
  const days: { day: string; items: NotificationRow[] }[] = [];
  for (const row of rows) {
    const day = dayOf(row.createdAt, local);
    const last = days.at(-1);
    if (last?.day === day) last.items.push(row);
    else days.push({ day, items: [row] });
  }
  const now = new Date();
  const today = dayOf(now.toISOString(), local);
  const yesterday = dayOf(new Date(now.getTime() - 86_400_000).toISOString(), local);
  const dayName = (day: string) => {
    if (local && day === today) return t('today');
    if (local && day === yesterday) return t('yesterday');
    return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(new Date(`${day}T00:00:00Z`));
  };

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
        <div data-testid="notification-list" className="flex flex-col gap-4">
          {days.map(({ day, items }) => (
            <section key={day} aria-label={dayName(day)} className="flex flex-col gap-2">
              <h2 className="px-1 text-sm font-semibold text-muted-foreground">{dayName(day)}</h2>
              <ul className="divide-y rounded-2xl bg-card px-2">
                {items.map((row) => (
                  <Item
                    key={row.id}
                    row={row}
                    busy={busy === row.id}
                    onRead={markRead}
                    local={local}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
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
