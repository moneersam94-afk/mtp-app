import { ChevronLeft } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { CannedForm, CannedItem } from '@/components/admin/support-canned';
import { Notice } from '@/components/ui/display';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/admin/support/replies'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('support.canned.title') };
}

/**
 * Canned replies (redesign step 10c-2): written by the owner in Arabic and English, none
 * shipped. A missing translation is flagged and falls back to the other language in a reply.
 * Saving and deleting are in the audit log.
 */
export default async function Page({ params }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.support.canned' });
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('admin_list_support_replies');
  if (error?.code === '42501') notFound();
  const replies = data ?? [];

  return (
    <>
      <div className="flex flex-col gap-1">
        <Link
          href="/admin/support"
          className="-ms-2 inline-flex min-h-11 items-center gap-1 self-start rounded-full ps-1 pe-3 font-semibold text-primary"
        >
          <ChevronLeft aria-hidden="true" className="size-5 ltr:rotate-180" />
          {t('back')}
        </Link>
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('title')}</h1>
        <p className="text-muted-foreground">{t('intro')}</p>
      </div>
      {error ? (
        <Notice kind="error" title={t('loadFailed')} />
      ) : replies.length === 0 ? (
        <Notice title={t('empty')} />
      ) : (
        <ul className="flex flex-col gap-3" data-testid="admin-canned-list">
          {replies.map((reply) => (
            <CannedItem
              key={reply.id}
              reply={reply}
              updated={<LocalTime iso={reply.updated_at} locale={locale} />}
            />
          ))}
        </ul>
      )}
      <section aria-labelledby="canned-new" className="flex flex-col gap-3 rounded-xl bg-card p-4">
        <h2 id="canned-new" className="text-lg font-semibold">
          {t('new')}
        </h2>
        <CannedForm />
      </section>
    </>
  );
}
