import { FileText, ImageIcon } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { ReplyForm } from '@/components/support/reply-form';
import { StatusBadge, SupportHeader } from '@/components/support/support-parts';
import type { SupportInfo, SupportTicket } from '@/components/support/types';
import { Notice } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { readLocale } from '@/lib/read-locale';
import { fileSize, isSupportCategory, isSupportStatus } from '@/lib/support';
import { supabaseServer } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

type Props = PageProps<'/[locale]/account/support/[id]'>;

/** How long a link to an attachment works: long enough to open it, short enough to expire. */
const LINK_SECONDS = 300;

function ticketId(raw: string) {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({
    locale: await readLocale(params),
    namespace: 'screens.support',
  });
  return { title: t('title') };
}

/**
 * One ticket: what it is about, the dispute's trade, every message with its files, and the
 * reply. Files open through links that expire; storage lets only the owner and staff sign.
 */
export default async function TicketPage({ params }: Props) {
  const locale = await readLocale(params);
  const { id: raw } = await params;
  const id = ticketId(raw);
  if (!id) notFound();

  const t = await getTranslations({ locale, namespace: 'support' });
  const supabase = await supabaseServer();
  const { support } = await getMessages();

  const [ticketResult, infoResult, claims] = await Promise.all([
    supabase.rpc('get_my_support_ticket', { p_ticket_id: id }),
    supabase.rpc('get_support_info'),
    supabase.auth.getClaims(),
  ]);
  if (ticketResult.error?.code === 'P0002') notFound();
  const ticket = ticketResult.data as SupportTicket | null;
  const info = infoResult.data?.[0] as SupportInfo | undefined;
  const userId = claims.data?.claims.sub;

  if (ticketResult.error || !ticket || !userId) {
    return (
      <>
        <SupportHeader back={t('ticket.back')} title={t('ticket.back')} />
        <Notice kind="error" title={t('ticket.loadFailed')} />
      </>
    );
  }

  const paths = ticket.messages.flatMap((message) => message.files.map((file) => file.path));
  const signed =
    paths.length > 0
      ? await supabase.storage.from('support-attachments').createSignedUrls(paths, LINK_SECONDS)
      : { data: [] };
  const links = new Map(
    (signed.data ?? []).flatMap((row) =>
      row.path && row.signedUrl ? [[row.path, row.signedUrl]] : [],
    ),
  );
  const status = isSupportStatus(ticket.status) ? ticket.status : 'waiting_us';

  return (
    <>
      <SupportHeader back={t('ticket.back')} title={ticket.subject}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-sm text-muted-foreground">
          <StatusBadge status={status} label={t(`statuses.${status}`)} />
          {isSupportCategory(ticket.category) && <span>{t(`categories.${ticket.category}`)}</span>}
          <span>
            {t('ticket.opened')} <LocalTime iso={ticket.created_at} locale={locale} />
          </span>
          {ticket.closed_at && (
            <span>
              {t('ticket.closedAt')} <LocalTime iso={ticket.closed_at} locale={locale} />
            </span>
          )}
        </div>
      </SupportHeader>

      <div className="flex rise-stagger flex-col gap-6">
        {ticket.trade && (
          <p className="rounded-xl bg-card px-5 py-4" data-testid="support-trade-line">
            <span className="text-muted-foreground">{t('ticket.trade')}: </span>
            <bdi className="font-semibold">
              {ticket.trade.instrument} · {ticket.trade.code}
            </bdi>
          </p>
        )}

        {ticket.house_position && (
          <p className="rounded-xl bg-card px-5 py-4" data-testid="support-house-position-line">
            <span className="text-muted-foreground">{t('ticket.housePosition')} </span>
            <bdi dir="ltr" className="font-semibold">
              {ticket.house_position.symbol} · #{ticket.house_position.id}
            </bdi>
          </p>
        )}

        <ol className="flex flex-col gap-3" data-testid="support-thread">
          {ticket.messages.map((message) => (
            <li
              key={message.id}
              data-testid="support-message"
              data-from={message.from_staff ? 'team' : 'you'}
              className={cn(
                'flex max-w-prose flex-col gap-2 rounded-2xl p-5',
                message.from_staff ? 'me-auto bg-card' : 'ms-auto bg-primary/10',
              )}
            >
              <p className="text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">
                  {message.from_staff ? t('ticket.team') : t('ticket.you')}
                </span>
                {' · '}
                <LocalTime iso={message.created_at} locale={locale} />
              </p>
              <p className="wrap-anywhere whitespace-pre-line">{message.body}</p>
              {message.files.length > 0 && (
                <ul className="flex flex-col gap-1">
                  {message.files.map((file, index) => {
                    const href = links.get(file.path);
                    const Icon = file.content_type === 'application/pdf' ? FileText : ImageIcon;
                    const label = `${t('ticket.file')} ${index + 1}`;
                    return (
                      <li key={file.path}>
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-touch items-center gap-2 rounded-lg font-semibold text-primary underline-offset-4 hover:underline"
                          >
                            <Icon aria-hidden="true" className="size-5 shrink-0" />
                            {label}
                            <bdi dir="ltr" className="text-sm text-muted-foreground tabular-nums">
                              {fileSize(file.size)}
                            </bdi>
                          </a>
                        ) : (
                          <span className="inline-flex min-h-touch items-center gap-2 text-muted-foreground">
                            <Icon aria-hidden="true" className="size-5 shrink-0" />
                            {label}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          ))}
        </ol>

        {info?.accepting ? (
          <NextIntlClientProvider messages={{ support }}>
            <ReplyForm
              ticketId={ticket.id}
              userId={userId}
              filesLimit={info.files_per_message ?? 0}
              status={status}
            />
          </NextIntlClientProvider>
        ) : (
          <Notice title={t('page.closed')} />
        )}
      </div>
    </>
  );
}
