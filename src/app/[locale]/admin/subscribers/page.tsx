import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { Avatar } from '@/components/account/avatar';
import { ContactsExport } from '@/components/admin/contacts-export';
import { Button } from '@/components/ui/button';
import { Notice, Tag } from '@/components/ui/display';
import { TextField } from '@/components/ui/field';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadSubscribers } from '@/lib/admin/load';
import { isShortSearch, readSearch, SEARCH_MAX } from '@/lib/admin/subscribers';
import { avatarUrl } from '@/lib/avatar';
import type { KycStatus } from '@/lib/kyc';
import { readLocale } from '@/lib/read-locale';
import { supabaseUrl } from '@/lib/supabase/env';

type Props = PageProps<'/[locale]/admin/subscribers'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('subscribers.title') };
}

// Finding a subscriber (task 1.9b). The database matches and limits the list; a search too
// short to be useful is not sent at all.
export default async function Page({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.subscribers' });
  const kycT = await getTranslations({ locale, namespace: 'identity.status' });
  const query = readSearch((await searchParams).q);
  const short = isShortSearch(query);
  const { subscribers, failed } = short
    ? { subscribers: [], failed: false }
    : await loadSubscribers(query);

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="min-w-0 text-xl font-semibold wrap-anywhere">{t('title')}</h1>
        <p className="text-muted-foreground">{t('intro')}</p>
      </div>
      <form
        role="search"
        className="flex flex-wrap items-end gap-3"
        data-testid="subscriber-search"
      >
        <div className="min-w-0 flex-1">
          <TextField
            name="q"
            type="search"
            label={t('searchLabel')}
            hint={t('searchHint')}
            defaultValue={query}
            maxLength={SEARCH_MAX}
            autoComplete="off"
            {...(short && { error: t('short') })}
          />
        </div>
        <Button type="submit">{t('search')}</Button>
      </form>
      {failed && <Notice kind="error" title={t('loadFailed')} />}
      {!failed && !short && subscribers.length === 0 && <Notice title={t('empty')} />}
      {subscribers.length > 0 && (
        <ul className="divide-y rounded-xl bg-card px-4" data-testid="subscriber-results">
          {subscribers.map((row) => (
            <li key={row.user_id}>
              <Link
                href={`/admin/subscribers/${row.user_id}`}
                className="flex min-h-11 pressable flex-wrap items-center gap-3 py-3"
                data-testid="subscriber-result"
                data-id={row.user_id}
              >
                <Avatar
                  username={row.username}
                  url={avatarUrl(supabaseUrl, row.avatar_path)}
                  size="md"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-semibold">
                    <bdi>{row.username ?? t('noUsername')}</bdi>
                  </span>
                  <span className="text-sm text-muted-foreground">
                    <bdi>{row.email}</bdi>
                    {row.full_name && (
                      <>
                        {' · '}
                        <bdi>{row.full_name}</bdi>
                      </>
                    )}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t('joined')} <LocalTime iso={row.created_at} locale={locale} />
                  </span>
                </span>
                <span className="flex flex-wrap gap-2">
                  <Tag>{kycT(row.kyc_status as KycStatus)}</Tag>
                  {row.suspended && (
                    <Tag>
                      <span data-testid="subscriber-suspended">{t('suspendedTag')}</span>
                    </Tag>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <ContactsExport />
    </>
  );
}
