import { ChevronLeft, FileText, ImageIcon } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { AdminReplyForm } from '@/components/admin/support-reply-form';
import { StatusBadge } from '@/components/support/support-parts';
import { Notice, Tag } from '@/components/ui/display';
import { Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';
import { fileSize, isSupportCategory, isSupportStatus } from '@/lib/support';
import { supabaseServer } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

type Props = PageProps<'/[locale]/admin/support/[id]'>;

/** How long a link to a file works: long enough to open it, short enough to expire. */
const LINK_SECONDS = 300;

type File = { path: string; content_type: string; size: number };
type Ticket = {
  id: number;
  category: string;
  subject: string;
  status: string;
  created_at: string;
  closed_at: string | null;
  overdue: boolean;
  user: {
    id: string;
    email: string;
    username: string | null;
    language: 'ar' | 'en';
    kyc: 'unverified' | 'in_review' | 'approved' | 'rejected' | 'revoked';
  };
  trade: {
    id: number;
    instrument: string;
    code: string;
    closed_at: string | null;
    result_percent: string | null;
    amount: string | null;
    profit: string | null;
    loss: string | null;
    fee: string | null;
    net: string | null;
    corrected: boolean | null;
  } | null;
  house_position: { id: number; symbol: string; opened_at: string } | null;
  messages: {
    id: number;
    from_staff: boolean;
    author: string | null;
    body: string;
    created_at: string;
    files: File[];
  }[];
};

function ticketId(raw: string) {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('support.title') };
}

/**
 * One ticket for the team (redesign step 10c-2): the subscriber, the disputed trade with the
 * subscriber's result and its proofs, the conversation, and the reply. A confirmed error is
 * fixed from the trade's page with a correction; nothing here changes a balance.
 */
export default async function Page({ params }: Props) {
  const locale = await readLocale(params);
  const { id: raw } = await params;
  const id = ticketId(raw);
  if (!id) notFound();

  const t = await getTranslations({ locale, namespace: 'admin.support' });
  const supabase = await supabaseServer();
  const [ticketResult, repliesResult, infoResult, claims] = await Promise.all([
    supabase.rpc('admin_get_support_ticket', { p_ticket_id: id }),
    supabase.rpc('admin_list_support_replies'),
    supabase.rpc('get_support_info'),
    supabase.auth.getClaims(),
  ]);
  if (ticketResult.error?.code === '42501' || ticketResult.error?.code === 'P0002') notFound();
  const ticket = ticketResult.data as Ticket | null;
  const staffId = claims.data?.claims.sub;

  if (ticketResult.error || !ticket) {
    return <Notice kind="error" title={t('ticket.loadFailed')} />;
  }

  // The subscriber's and the team's files sign through the support bucket's own rule. The
  // trade's proofs need the trades permission: without it they open from the trade's page.
  const paths = ticket.messages.flatMap((message) => message.files.map((file) => file.path));
  const proofs = ticket.trade
    ? await supabase.rpc('admin_trade_proofs', { p_trade_id: ticket.trade.id })
    : null;
  const proofPaths = (proofs?.data ?? []).map((proof) => proof.object_path);
  const [signed, signedProofs] = await Promise.all([
    paths.length > 0
      ? supabase.storage.from('support-attachments').createSignedUrls(paths, LINK_SECONDS)
      : { data: [] },
    proofPaths.length > 0
      ? supabase.storage.from('trade-proofs').createSignedUrls(proofPaths, LINK_SECONDS)
      : { data: [] },
  ]);
  const links = new Map(
    [...(signed.data ?? []), ...(signedProofs.data ?? [])].flatMap((row) =>
      row.path && row.signedUrl ? [[row.path, row.signedUrl] as const] : [],
    ),
  );
  const status = isSupportStatus(ticket.status) ? ticket.status : 'waiting_us';
  const canReply = !repliesResult.error && !!staffId;
  const files = infoResult.data?.[0]?.files_per_message ?? 0;

  return (
    <>
      <div className="flex flex-col gap-1">
        <Link
          href="/admin/support"
          className="-ms-2 inline-flex min-h-11 items-center gap-1 self-start rounded-full ps-1 pe-3 font-semibold text-primary"
        >
          <ChevronLeft aria-hidden="true" className="size-5 ltr:rotate-180" />
          {t('ticket.back')}
        </Link>
        <h1 className="text-xl font-semibold wrap-anywhere">{ticket.subject}</h1>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-sm text-muted-foreground">
          <StatusBadge status={status} label={t(`statuses.${status}`)} />
          {ticket.overdue && (
            <span className="inline-flex rounded-full bg-destructive px-2.5 py-0.5 font-semibold text-destructive-foreground">
              {t('overdue')}
            </span>
          )}
          {isSupportCategory(ticket.category) && <Tag>{t(`categories.${ticket.category}`)}</Tag>}
          <span>
            {t('ticket.opened')} <LocalTime iso={ticket.created_at} locale={locale} />
          </span>
          {ticket.closed_at && (
            <span>
              {t('ticket.closedAt')} <LocalTime iso={ticket.closed_at} locale={locale} />
            </span>
          )}
        </div>
      </div>

      <section aria-labelledby="ticket-subscriber" className="flex flex-col gap-2">
        <h2 id="ticket-subscriber" className="text-lg font-semibold">
          {t('ticket.subscriber')}
        </h2>
        <div className="divide-y rounded-xl bg-card px-4" data-testid="admin-support-subscriber">
          <Row label={t('ticket.email')}>
            <bdi className="wrap-anywhere">{ticket.user.email}</bdi>
          </Row>
          <Row label={t('ticket.username')}>
            {ticket.user.username ? (
              <bdi dir="ltr">{ticket.user.username}</bdi>
            ) : (
              <span className="text-muted-foreground">{t('ticket.noUsername')}</span>
            )}
          </Row>
          <Row label={t('ticket.language')}>{t(`ticket.languages.${ticket.user.language}`)}</Row>
          <Row label={t('ticket.kyc')}>{t(`ticket.kycStatuses.${ticket.user.kyc}`)}</Row>
          <div className="py-2">
            <Link
              href={`/admin/subscribers/${ticket.user.id}`}
              className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
            >
              {t('ticket.openSubscriber')}
            </Link>
          </div>
        </div>
      </section>

      {ticket.trade && (
        <section
          aria-labelledby="ticket-trade"
          className="flex flex-col gap-2"
          data-testid="admin-support-trade"
        >
          <h2 id="ticket-trade" className="text-lg font-semibold">
            {t('ticket.trade')}
          </h2>
          <div className="divide-y rounded-xl bg-card px-4">
            <Row label={t('ticket.instrument')}>
              <bdi dir="ltr" className="font-semibold">
                {ticket.trade.instrument} · {ticket.trade.code}
              </bdi>
            </Row>
            {ticket.trade.closed_at && (
              <Row label={t('ticket.closedOn')}>
                <LocalTime iso={ticket.trade.closed_at} locale={locale} />
              </Row>
            )}
            {ticket.trade.result_percent !== null && (
              <Row label={t('ticket.result')}>
                <bdi dir="ltr" className="tabular-nums">
                  {ticket.trade.result_percent}%
                </bdi>
              </Row>
            )}
            {ticket.trade.amount === null ? (
              <p className="py-3 text-muted-foreground">{t('ticket.notSettled')}</p>
            ) : (
              (['amount', 'profit', 'loss', 'fee', 'net'] as const).map((key) => (
                <Row key={key} label={t(`ticket.${key}`)}>
                  <bdi dir="ltr" className="tabular-nums">
                    {ticket.trade![key]} USDT
                  </bdi>
                </Row>
              ))
            )}
            {ticket.trade.corrected && (
              <div className="py-3">
                <Tag>{t('ticket.corrected')}</Tag>
              </div>
            )}
            <div className="flex flex-col gap-2 py-3">
              <h3 className="font-semibold">{t('ticket.proofs')}</h3>
              {proofs?.error ? (
                <p className="text-sm text-muted-foreground">{t('ticket.proofsElsewhere')}</p>
              ) : proofPaths.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('ticket.noProofs')}</p>
              ) : (
                <ul className="flex flex-col">
                  {proofPaths.map((path, index) => (
                    <li key={path}>
                      <FileLink
                        href={links.get(path)}
                        label={t('ticket.proof', { number: index + 1 })}
                        pdf={path.endsWith('.pdf')}
                      />
                    </li>
                  ))}
                </ul>
              )}
              <Link
                href={`/admin/trades/${ticket.trade.id}`}
                className="inline-flex min-h-11 items-center self-start font-semibold text-primary underline-offset-4 hover:underline"
              >
                {t('ticket.openTrade')}
              </Link>
            </div>
          </div>
          <p className="px-1 text-sm text-muted-foreground">{t('ticket.disputeHint')}</p>
        </section>
      )}

      {ticket.house_position && (
        <section
          aria-labelledby="ticket-house-position"
          className="flex flex-col gap-2"
          data-testid="admin-support-house-position"
        >
          <h2 id="ticket-house-position" className="text-lg font-semibold">
            {t('ticket.housePosition')}
          </h2>
          <div className="divide-y rounded-xl bg-card px-4">
            <Row label={t('ticket.instrument')}>
              <bdi dir="ltr" className="font-semibold">
                {ticket.house_position.symbol} · #{ticket.house_position.id}
              </bdi>
            </Row>
            <Row label={t('ticket.opened')}>
              <LocalTime iso={ticket.house_position.opened_at} locale={locale} />
            </Row>
            <div className="py-2">
              <Link
                href={`/admin/house/positions/${ticket.house_position.id}`}
                className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
              >
                {t('ticket.openHousePosition')}
              </Link>
            </div>
          </div>
          <p className="px-1 text-sm text-muted-foreground">{t('ticket.houseDisputeHint')}</p>
        </section>
      )}

      <section aria-labelledby="ticket-thread" className="flex flex-col gap-3">
        <h2 id="ticket-thread" className="text-lg font-semibold">
          {t('ticket.thread')}
        </h2>
        <ol className="flex flex-col gap-3" data-testid="admin-support-thread">
          {ticket.messages.map((message) => (
            <li
              key={message.id}
              data-testid="admin-support-message"
              data-from={message.from_staff ? 'team' : 'subscriber'}
              className={cn(
                'flex max-w-prose flex-col gap-2 rounded-2xl p-4',
                message.from_staff ? 'ms-auto bg-primary/10' : 'me-auto bg-card',
              )}
            >
              <p className="text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">
                  {message.from_staff ? t('ticket.fromTeam') : t('ticket.fromSubscriber')}
                </span>
                {message.from_staff && message.author && (
                  <>
                    {' · '}
                    <bdi dir="ltr">{message.author}</bdi>
                  </>
                )}
                {' · '}
                <LocalTime iso={message.created_at} locale={locale} />
              </p>
              <p className="wrap-anywhere whitespace-pre-line">{message.body}</p>
              {message.files.length > 0 && (
                <ul className="flex flex-col">
                  {message.files.map((file, index) => (
                    <li key={file.path}>
                      <FileLink
                        href={links.get(file.path)}
                        label={t('ticket.file', { number: index + 1 })}
                        pdf={file.content_type === 'application/pdf'}
                        size={file.size}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </section>

      {canReply && (
        <AdminReplyForm
          ticketId={ticket.id}
          staffId={staffId}
          filesLimit={files}
          status={status}
          language={ticket.user.language}
          replies={repliesResult.data ?? []}
        />
      )}
    </>
  );
}

function FileLink({
  href,
  label,
  pdf,
  size,
}: {
  href: string | undefined;
  label: string;
  pdf: boolean;
  size?: number;
}) {
  const Icon = pdf ? FileText : ImageIcon;
  const content = (
    <>
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      {label}
      {size !== undefined && (
        <bdi dir="ltr" className="text-sm text-muted-foreground tabular-nums">
          {fileSize(size)}
        </bdi>
      )}
    </>
  );
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-2 rounded-lg font-semibold text-primary underline-offset-4 hover:underline"
    >
      {content}
    </a>
  ) : (
    <span className="inline-flex min-h-11 items-center gap-2 text-muted-foreground">{content}</span>
  );
}
