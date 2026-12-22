import { ChevronLeft, MessageSquareText } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { Notice, Tag } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { readSupportInboxStatus, SUPPORT_INBOX_STATUSES } from '@/lib/admin/support';
import { readLocale } from '@/lib/read-locale';
import { isSupportCategory } from '@/lib/support';
import { supabaseServer } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

type Props = PageProps<'/[locale]/admin/support'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('support.title') };
}

/**
 * The support inbox (redesign step 10c-2): one list per state, the tickets waiting for the
 * team first and the longest wait at the top, with the ones past the response target marked.
 * Without support.read the page is "not found", like every admin area.
 */
export default async function Page({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.support' });
  const status = readSupportInboxStatus((await searchParams).status);
  const supabase = await supabaseServer();

  const [list, counts] = await Promise.all([
    supabase.rpc('admin_list_support_tickets', { p_status: status }),
    supabase.rpc('admin_support_counts'),
  ]);
  if (list.error?.code === '42501' || counts.error?.code === '42501') notFound();
  const tickets = list.data ?? [];
  const count = counts.data?.[0];

  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
          <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('title')}</h1>
          <Link
            href="/admin/support/replies"
            className="inline-flex min-h-11 pressable items-center gap-2 rounded-md px-3 font-semibold text-primary hover:bg-muted"
          >
            <MessageSquareText aria-hidden="true" className="size-5" />
            {t('repliesLink')}
          </Link>
        </div>
        <p className="text-muted-foreground">{t('intro')}</p>
        <nav aria-label={t('title')} className="flex flex-wrap gap-1">
          {SUPPORT_INBOX_STATUSES.map((key) => (
            <Link
              key={key}
              href={{ pathname: '/admin/support', query: { status: key } }}
              aria-current={key === status ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 pressable items-center gap-2 rounded-md px-3 hover:bg-muted',
                key === status && 'bg-muted font-semibold',
              )}
            >
              {t(`lists.${key}`)}
              {count && (
                <span className="text-sm text-muted-foreground tabular-nums">{count[key]}</span>
              )}
            </Link>
          ))}
        </nav>
      </div>
      {count && count.overdue > 0 && (
        <Notice kind="error" title={t('overdueCount', { count: count.overdue })} />
      )}
      {list.error || counts.error ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : tickets.length === 0 ? (
        <Notice title={t('empty')} />
      ) : (
        <ul
          className="flex flex-col overflow-hidden rounded-xl bg-card"
          data-testid="admin-support-list"
        >
          {tickets.map((ticket) => (
            <li
              key={ticket.id}
              className="border-b border-border last:border-b-0"
              data-testid="admin-support-row"
              data-overdue={ticket.overdue}
            >
              <Link
                href={`/admin/support/${ticket.id}`}
                className="flex min-h-touch pressable items-center gap-3 px-4 py-3 hover:bg-muted"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0 font-semibold wrap-anywhere">{ticket.subject}</span>
                    {ticket.overdue && (
                      <span className="inline-flex rounded-full bg-destructive px-2.5 py-0.5 text-sm font-semibold text-destructive-foreground">
                        {t('overdue')}
                      </span>
                    )}
                    {isSupportCategory(ticket.category) && (
                      <Tag>{t(`categories.${ticket.category}`)}</Tag>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    <bdi className="wrap-anywhere">{ticket.username ?? ticket.email}</bdi>
                    {' · '}
                    {t('messages', { count: ticket.messages })}
                    {ticket.files > 0 && <> · {t('files', { count: ticket.files })}</>}
                    {' · '}
                    {t('updated')} <LocalTime iso={ticket.updated_at} locale={locale} />
                  </p>
                </div>
                <ChevronLeft
                  aria-hidden="true"
                  className="size-5 shrink-0 text-muted-foreground ltr:rotate-180"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
