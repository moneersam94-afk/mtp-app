import { LifeBuoy } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { SettingsSubHeader } from '@/components/account/settings-frame';
import { buttonStyles } from '@/components/ui/button-styles';
import { Link } from '@/i18n/navigation';
import { readLocale } from '@/lib/read-locale';

type Props = PageProps<'/[locale]/account/settings/close-account'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({
    locale: await readLocale(params),
    namespace: 'accountHub.closeAccount',
  });
  return { title: t('title') };
}

/**
 * How an account is closed (redesign step 10; Apple asks for a clear way to it). The request
 * is a support ticket with its subject filled in (step 10c). Closing itself is a later task:
 * it needs the legal retention period.
 */
export default async function CloseAccountPage({ params }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'accountHub' });

  return (
    <>
      <SettingsSubHeader
        back={t('back')}
        title={t('closeAccount.title')}
        intro={t('closeAccount.intro')}
      />
      <section aria-labelledby="close-before" className="flex flex-col gap-2">
        <h2 id="close-before" className="text-lg font-semibold">
          {t('closeAccount.before')}
        </h2>
        <ul className="flex list-disc flex-col gap-2 rounded-xl bg-card p-5 ps-10">
          <li>{t('closeAccount.withdraw')}</li>
          <li>{t('closeAccount.noTrades')}</li>
        </ul>
      </section>
      <section aria-labelledby="close-after" className="flex flex-col gap-2">
        <h2 id="close-after" className="text-lg font-semibold">
          {t('closeAccount.after')}
        </h2>
        <ul className="flex list-disc flex-col gap-2 rounded-xl bg-card p-5 ps-10">
          <li>{t('closeAccount.personal')}</li>
          <li>{t('closeAccount.records')}</li>
          <li>{t('closeAccount.team')}</li>
        </ul>
      </section>
      <div className="flex flex-col items-start gap-3 rounded-xl bg-card p-5">
        <p>{t('closeAccount.how')}</p>
        <Link
          href="/account/support/new?category=account&preset=close"
          className={buttonStyles({ variant: 'secondary' })}
          data-testid="close-account-request"
        >
          <LifeBuoy aria-hidden="true" className="size-5" />
          {t('closeAccount.support')}
        </Link>
      </div>
    </>
  );
}
