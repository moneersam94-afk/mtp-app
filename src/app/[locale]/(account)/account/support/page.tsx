import { ChevronLeft, LifeBuoy, Plus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { screenMetadata } from '@/components/shell/placeholder-screen';
import { StatusBadge } from '@/components/support/support-parts';
import type { SupportInfo, SupportTicketRow } from '@/components/support/types';
import { buttonStyles } from '@/components/ui/button-styles';
import { EmptyState, Notice } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';
import { isSupportCategory, isSupportStatus } from '@/lib/support';
import { supabaseServer } from '@/lib/supabase/server';

export const generateMetadata = screenMetadata('support');

/**
 * The account's support tickets (redesign step 10c): how soon the team replies, a way to
 * open a new ticket when the limits allow it, and every ticket with its state, open first.
 */
export default async function Page({ params }: PageProps<'/[locale]/account/support'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'support' });
  const title = await getTranslations({ locale, namespace: 'screens.support' });
  const supabase = await supabaseServer();

  const [infoResult, ticketsResult] = await Promise.all([
    supabase.rpc('get_support_info'),
    supabase.rpc('get_my_support_tickets'),
  ]);
  const info = infoResult.data?.[0] as SupportInfo | undefined;
  const tickets = (ticketsResult.data ?? []) as SupportTicketRow[];
  const failed = infoResult.error || ticketsResult.error || !info;

  const atOpenLimit = !!info && info.open_tickets !== null && info.open_now >= info.open_tickets;
  const atDailyLimit =
    !!info && info.daily_tickets !== null && info.tickets_today >= info.daily_tickets;
  const canOpen = !!info?.accepting && !atOpenLimit && !atDailyLimit;

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{title('title')}</h1>
        <p className="text-muted-foreground">{t('page.intro')}</p>
        {info?.accepting && info.response_hours !== null && (
          <p data-testid="support-response" className="text-muted-foreground">
            {t('page.response', { hours: info.response_hours })}
          </p>
        )}
      </div>
      {failed ? (
        <Notice kind="error" title={t('page.loadFailed')} />
      ) : (
        <div className="flex rise-stagger flex-col gap-6">
          {!info.accepting ? (
            <Notice title={t('page.closed')} />
          ) : atOpenLimit ? (
            <Notice title={t('page.openLimit', { count: info.open_now })} />
          ) : atDailyLimit ? (
            <Notice title={t('page.dailyLimit')} />
          ) : null}
          {canOpen && (
            <div>
              <Link
                href="/account/support/new"
                className={buttonStyles()}
                data-testid="support-new-link"
              >
                <Plus aria-hidden="true" className="size-5" />
                {t('page.new')}
              </Link>
            </div>
          )}
          {tickets.length === 0 ? (
            <EmptyState icon={LifeBuoy} title={t('page.emptyTitle')} text={t('page.emptyText')} />
          ) : (
            <section aria-labelledby="support-list" className="flex flex-col gap-2">
              <h2 id="support-list" className="px-1 text-lg font-semibold">
                {t('page.list')}
              </h2>
              <ul className="flex flex-col overflow-hidden rounded-2xl bg-card">
                {tickets.map((ticket) => (
                  <li
                    key={ticket.id}
                    className="border-b border-border last:border-b-0"
                    data-testid="support-ticket-row"
                  >
                    <Link
                      href={`/account/support/${ticket.id}`}
                      className="flex min-h-touch pressable items-center gap-3 px-5 py-4 hover:bg-muted"
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="min-w-0 font-semibold wrap-anywhere">
                            {ticket.subject}
                          </span>
                          {isSupportStatus(ticket.status) && (
                            <StatusBadge
                              status={ticket.status}
                              label={t(`statuses.${ticket.status}`)}
                            />
                          )}
                        </div>
                        <p className="text-sm text-muted-foreground">
                          {isSupportCategory(ticket.category) &&
                            `${t(`categories.${ticket.category}`)} · `}
                          {t('page.messages', { count: ticket.messages })}
                          {' · '}
                          {t('page.updated')} <LocalTime iso={ticket.updated_at} locale={locale} />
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
            </section>
          )}
        </div>
      )}
    </>
  );
}
