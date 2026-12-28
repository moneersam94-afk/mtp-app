import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { Avatar } from '@/components/account/avatar';
import { ContactsExport } from '@/components/admin/contacts-export';
import { Button } from '@/components/ui/button';
import { BroadcastForm, ExportSubscribers } from '@/components/admin/subscriber-actions';
import { Amount } from '@/components/ui/amount';
import { Disclosure, Notice, Tag } from '@/components/ui/display';
import { SelectField, TextField } from '@/components/ui/field';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadBroadcasts, loadSubscribers } from '@/lib/admin/load';
import {
  BALANCE_FILTERS,
  inLanguage,
  isShortSearch,
  KYC_FILTERS,
  listHref,
  PAGE_SIZE,
  readListFilters,
  SEARCH_MAX,
  SORTS,
  STATE_FILTERS,
} from '@/lib/admin/subscribers';
import { avatarUrl } from '@/lib/avatar';
import type { KycStatus } from '@/lib/kyc';
import { parseUsdt } from '@/lib/money';
import { readLocale } from '@/lib/read-locale';
import { supabaseUrl } from '@/lib/supabase/env';

type Props = PageProps<'/[locale]/admin/subscribers'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('subscribers.title') };
}

// Finding a subscriber (task 1.9b), with filters, pages and an export (admin powers,
// part 4). The database matches and orders the list; a search too short to be useful is
// not sent at all.
export default async function Page({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.subscribers' });
  const kycT = await getTranslations({ locale, namespace: 'identity.status' });
  const filters = readListFilters(await searchParams);
  const query = filters.query;
  const short = isShortSearch(query);
  const [{ subscribers, matches, failed }, broadcasts] = await Promise.all([
    short ? { subscribers: [], matches: 0, failed: false } : loadSubscribers(filters),
    loadBroadcasts(),
  ]);
  const pages = Math.max(1, Math.ceil(matches / PAGE_SIZE));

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
        <SelectField name="kyc" label={t('filters.kyc')} defaultValue={filters.kyc ?? ''}>
          <option value="">{t('filters.any')}</option>
          {KYC_FILTERS.map((value) => (
            <option key={value} value={value}>
              {kycT(value)}
            </option>
          ))}
        </SelectField>
        <SelectField name="state" label={t('filters.state')} defaultValue={filters.state ?? ''}>
          <option value="">{t('filters.any')}</option>
          {STATE_FILTERS.map((value) => (
            <option key={value} value={value}>
              {t(`filters.states.${value}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          name="balance"
          label={t('filters.balance')}
          defaultValue={filters.balance ?? ''}
        >
          <option value="">{t('filters.any')}</option>
          {BALANCE_FILTERS.map((value) => (
            <option key={value} value={value}>
              {t(`filters.balances.${value}`)}
            </option>
          ))}
        </SelectField>
        <SelectField name="sort" label={t('filters.sort')} defaultValue={filters.sort}>
          {SORTS.map((value) => (
            <option key={value} value={value}>
              {t(`filters.sorts.${value}`)}
            </option>
          ))}
        </SelectField>
        <Button type="submit">{t('search')}</Button>
      </form>
      {!failed && !short && subscribers.length > 0 && (
        <p className="text-muted-foreground" data-testid="subscriber-matches">
          {t('matches', { count: matches })}
        </p>
      )}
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
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm" data-testid="subscriber-held">
                    <Amount value={parseUsdt(row.total)} />
                  </span>
                  <Tag>{kycT(row.kyc_status as KycStatus)}</Tag>
                  {row.state !== 'active' && (
                    <Tag>
                      <span data-testid="subscriber-suspended" data-state={row.state}>
                        {row.state === 'frozen' ? t('frozenTag') : t('suspendedTag')}
                      </span>
                    </Tag>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav aria-label={t('pages.label')} className="flex flex-wrap items-center gap-4">
          {filters.page > 1 && (
            <Link href={listHref(filters, filters.page - 1)} className="min-h-11 underline">
              {t('pages.previous')}
            </Link>
          )}
          <span className="text-muted-foreground">
            {t('pages.of', { page: filters.page, pages })}
          </span>
          {filters.page < pages && (
            <Link href={listHref(filters, filters.page + 1)} className="min-h-11 underline">
              {t('pages.next')}
            </Link>
          )}
        </nav>
      )}
      <Disclosure summary={t('export.title')}>
        <ExportSubscribers filters={filters} />
      </Disclosure>
      <Disclosure summary={t('messages.everyoneTitle')}>
        <div className="flex flex-col gap-4">
          <BroadcastForm />
          {broadcasts.messages.length > 0 && (
            <ul className="divide-y rounded-xl bg-card px-4" data-testid="broadcasts">
              {broadcasts.messages.map((message) => (
                <li key={message.id} className="flex flex-col gap-1 py-3">
                  <span className="font-semibold">
                    <bdi>{inLanguage(message.title, locale)}</bdi>
                  </span>
                  <span className="whitespace-pre-line">
                    <bdi>{inLanguage(message.body, locale)}</bdi>
                  </span>
                  <span className="text-sm text-muted-foreground">
                    <LocalTime iso={message.created_at} locale={locale} />
                    {' · '}
                    {t('messages.reach', { count: message.recipients })}
                    {message.created_by && (
                      <>
                        {' · '}
                        <bdi>{message.created_by}</bdi>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Disclosure>
      <ContactsExport />
    </>
  );
}
