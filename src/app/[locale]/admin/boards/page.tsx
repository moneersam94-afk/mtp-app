import type { Metadata } from 'next';
import { Plus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { BoardSettingsForm } from '@/components/admin/board-actions';
import { Amount } from '@/components/ui/amount';
import { buttonStyles } from '@/components/ui/button-styles';
import { DataTable, Notice, Tag } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { loadAdminBoards, loadBoardSettings } from '@/lib/admin/boards';
import { isBoardKind, isBoardStatus, monthName } from '@/lib/boards';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/boards'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('boards.title') };
}

// The monthly referral and academy champions (redesign step 9c-2). The boards always show;
// prizes exist only for a month the admin publishes them for, from that month's marketing
// budget (set on the challenges page).
export default async function Page({ params }: PageProps<'/[locale]/admin/boards'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin' });
  const [{ boards, failed }, settings] = await Promise.all([
    loadAdminBoards(),
    loadBoardSettings(),
  ]);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('boards.title')}</h1>
        <Link href="/admin/boards/new" className={buttonStyles()}>
          <Plus aria-hidden="true" className="size-5 shrink-0" />
          {t('boards.new')}
        </Link>
      </div>
      <p className="text-muted-foreground">
        {t('boards.lead')}{' '}
        <Link href="/admin/challenges" className="underline underline-offset-4">
          {t('boards.budgetLink')}
        </Link>
      </p>
      <Notice title={t('boards.legal')} />

      <section
        aria-labelledby="board-settings-title"
        className="flex flex-col gap-3 rounded-2xl bg-card p-5"
      >
        <h2 id="board-settings-title" className="text-lg font-semibold">
          {t('boards.settings.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('boards.settings.lead')}</p>
        {settings.failed ? (
          <Notice kind="error" title={t('boards.loadFailed')} />
        ) : (
          <BoardSettingsForm current={settings.settings} versions={settings.versions} />
        )}
      </section>

      {failed && <Notice kind="error" title={t('boards.loadFailed')} />}
      {!failed && boards.length === 0 && (
        <p className="text-muted-foreground">{t('boards.empty')}</p>
      )}

      {boards.length > 0 && (
        <DataTable
          caption={t('boards.list')}
          columns={[
            { key: 'board', label: t('boards.columns.board') },
            { key: 'month', label: t('boards.columns.month') },
            { key: 'status', label: t('boards.columns.status') },
            { key: 'prizes', label: t('boards.columns.prizes'), numeric: true },
            { key: 'results', label: t('boards.columns.results'), numeric: true },
          ]}
          rows={boards.map((board) => ({
            id: String(board.id),
            cells: {
              board: (
                <Link
                  href={`/admin/boards/${board.id}`}
                  className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
                >
                  {isBoardKind(board.kind) ? t(`boards.kinds.${board.kind}`) : board.kind}
                </Link>
              ),
              month: monthName(board.month, locale),
              status: isBoardStatus(board.status) ? (
                <Tag>{t(`boards.status.${board.status}`)}</Tag>
              ) : null,
              prizes: <Amount value={parseUsdt(board.prize_total)} />,
              results: <span className="tabular-nums">{board.results ?? '—'}</span>,
            },
          }))}
        />
      )}
    </>
  );
}
