import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { buttonStyles } from '@/components/ui/button-styles';
import { DataTable, Notice } from '@/components/ui/display';
import { TextField } from '@/components/ui/field';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadAudit } from '@/lib/admin/platform';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/audit'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('audit.title') };
}

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

// The whole audit log, newest first, 100 at a time (admin powers, part 7). It is never
// changed; this screen only reads it.
export default async function Page({ params, searchParams }: PageProps<'/[locale]/admin/audit'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.audit' });
  const query = await searchParams;
  const action = (one(query.action) ?? '').trim().slice(0, 60);
  const beforeText = one(query.before) ?? '';
  const before = /^[1-9][0-9]{0,17}$/.test(beforeText) ? Number(beforeText) : null;
  const { rows, failed } = await loadAudit(action, before);
  const oldest = rows.at(-1)?.id;

  return (
    <>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-muted-foreground">{t('lead')}</p>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <TextField
            name="action"
            dir="ltr"
            label={t('filter')}
            hint={t('filterHint')}
            defaultValue={action}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        </div>
        <button type="submit" className={buttonStyles({ variant: 'secondary' })}>
          {t('apply')}
        </button>
      </form>
      {failed && <Notice kind="error" title={t('loadFailed')} />}
      {!failed && rows.length === 0 && <p className="text-muted-foreground">{t('empty')}</p>}
      {rows.length > 0 && (
        <DataTable
          caption={t('title')}
          columns={[
            { key: 'time', label: t('columns.time'), date: true },
            { key: 'actor', label: t('columns.actor') },
            { key: 'action', label: t('columns.action') },
            { key: 'target', label: t('columns.target') },
            { key: 'reason', label: t('columns.reason') },
            { key: 'change', label: t('columns.change') },
          ]}
          rows={rows.map((row) => ({
            id: String(row.id),
            cells: {
              time: <LocalTime iso={row.occurred_at} locale={locale} />,
              actor: <bdi>{row.actor_email ?? t('system')}</bdi>,
              action: (
                <bdi dir="ltr" className="font-mono text-sm">
                  {row.action}
                </bdi>
              ),
              target: (
                <bdi dir="ltr" className="text-sm">
                  {row.target_type}
                  {row.target_id ? ` ${row.target_id}` : ''}
                </bdi>
              ),
              reason: row.reason ? <bdi>{row.reason}</bdi> : null,
              change:
                row.after || row.before ? (
                  <details>
                    <summary className="cursor-pointer text-sm">{t('show')}</summary>
                    <pre dir="ltr" className="max-w-96 overflow-x-auto text-xs whitespace-pre-wrap">
                      {JSON.stringify({ before: row.before, after: row.after }, null, 1)}
                    </pre>
                  </details>
                ) : null,
            },
          }))}
        />
      )}
      {rows.length === 100 && oldest !== undefined && (
        <Link
          href={{ pathname: '/admin/audit', query: { ...(action && { action }), before: oldest } }}
          className={buttonStyles({ variant: 'secondary' })}
        >
          {t('older')}
        </Link>
      )}
    </>
  );
}
