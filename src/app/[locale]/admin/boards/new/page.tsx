import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { BoardForm } from '@/components/admin/board-form';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { loadAdminBoards } from '@/lib/admin/boards';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/boards/new'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('boards.new') };
}

// ?copy=<id> starts from an earlier month's prizes.
export default async function Page({
  params,
  searchParams,
}: PageProps<'/[locale]/admin/boards/new'>) {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  const copy = Number((await searchParams).copy);
  // Reading one board, or none, still checks the permission.
  const { boards, failed } = await loadAdminBoards(Number.isInteger(copy) && copy > 0 ? copy : 0);
  const source = boards[0];

  return (
    <>
      <Link
        href="/admin/boards"
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t('boards.back')}
      </Link>
      <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">
        {source ? t('boards.copyTitle') : t('boards.new')}
      </h1>
      {failed ? (
        <Notice kind="error" title={t('boards.loadFailed')} />
      ) : (
        <BoardForm {...(source && { board: source })} />
      )}
    </>
  );
}
