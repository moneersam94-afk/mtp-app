import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { NewTicketForm } from '@/components/support/new-ticket-form';
import { SupportHeader } from '@/components/support/support-parts';
import type { DisputePosition, DisputeTrade, SupportInfo } from '@/components/support/types';
import { Notice } from '@/components/ui/display';
import { readLocale } from '@/lib/read-locale';
import { isSupportCategory, type SupportCategory } from '@/lib/support';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/account/support/new'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'support.new' });
  return { title: t('title') };
}

/**
 * A new ticket. `?category=account&preset=close` comes from the close-account screen and
 * fills in the subject; the person still writes the message and sends it.
 */
export default async function NewTicketPage({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'support' });
  const query = await searchParams;
  const supabase = await supabaseServer();
  const { support } = await getMessages();

  const [infoResult, tradesResult, positionsResult, claims] = await Promise.all([
    supabase.rpc('get_support_info'),
    supabase.rpc('get_my_trades'),
    supabase.rpc('get_my_support_house_positions'),
    supabase.auth.getClaims(),
  ]);
  const info = infoResult.data?.[0] as SupportInfo | undefined;
  const userId = claims.data?.claims.sub;

  const asked = typeof query.category === 'string' ? query.category : undefined;
  const category: SupportCategory = isSupportCategory(asked) ? asked : 'other';
  const subject = category === 'account' && query.preset === 'close' ? t('new.closeSubject') : '';

  // A dispute is about a closed trade the person joined: one line per trade, newest first.
  const seen = new Set<number>();
  const trades: DisputeTrade[] = (tradesResult.data ?? [])
    .filter((row) => row.closed_at)
    .sort((a, b) => b.closed_at.localeCompare(a.closed_at))
    .filter((row) => !seen.has(row.trade_id) && seen.add(row.trade_id))
    .map((row) => ({
      id: row.trade_id,
      label: `${row.instrument} · ${row.code} · ${row.closed_at.slice(0, 10)}`,
    }));

  const positions: DisputePosition[] = positionsResult.data ?? [];
  const position =
    category === 'house_trade_dispute' && typeof query.position === 'string'
      ? (positions.find((item) => String(item.id) === query.position)?.id ?? null)
      : null;

  const blocked =
    !info?.accepting ||
    (info.open_tickets !== null && info.open_now >= info.open_tickets) ||
    (info.daily_tickets !== null && info.tickets_today >= info.daily_tickets);

  return (
    <>
      <SupportHeader back={t('ticket.back')} title={t('new.title')} intro={t('new.intro')} />
      {infoResult.error || tradesResult.error || !info || !userId ? (
        <Notice kind="error" title={t('page.loadFailed')} />
      ) : !info.accepting ? (
        <Notice title={t('page.closed')} />
      ) : blocked ? (
        <Notice
          title={
            info.open_tickets !== null && info.open_now >= info.open_tickets
              ? t('page.openLimit', { count: info.open_now })
              : t('page.dailyLimit')
          }
        />
      ) : (
        <NextIntlClientProvider messages={{ support }}>
          <NewTicketForm
            userId={userId}
            filesLimit={info.files_per_message ?? 0}
            trades={trades}
            positions={positions}
            positionsUnavailable={!!positionsResult.error}
            initial={{ category, subject, position }}
          />
        </NextIntlClientProvider>
      )}
    </>
  );
}
