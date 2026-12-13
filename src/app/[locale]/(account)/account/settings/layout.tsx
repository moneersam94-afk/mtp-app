import { SettingsAside } from '@/components/account/settings-frame';
import { SettingsNav } from '@/components/account/settings-nav';
import { readAccountSummary } from '@/lib/account-summary';
import { readLocale } from '@/lib/read-locale';

/**
 * The account and its settings (redesign step 10). On phones: the list, then each section
 * on its own screen. On large screens: the list stays at the start, the section beside it.
 */
export default async function SettingsLayout({
  children,
  params,
}: LayoutProps<'/[locale]/account/settings'>) {
  const locale = await readLocale(params);
  const summary = await readAccountSummary();

  return (
    // Wider than other screens: two panes side by side need the room.
    <div data-wide className="flex flex-col gap-8 lg:flex-row">
      <SettingsAside>
        <SettingsNav locale={locale} summary={summary} />
      </SettingsAside>
      <div className="flex min-w-0 flex-1 flex-col gap-4">{children}</div>
    </div>
  );
}
