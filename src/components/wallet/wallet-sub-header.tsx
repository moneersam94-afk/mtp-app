import { ChevronLeft } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

/** The title of a wallet screen, under a way back to the wallet. */
export async function WalletSubHeader({
  locale,
  title,
  id,
  children,
}: {
  locale: Locale;
  title: string;
  id?: string;
  children?: ReactNode;
}) {
  const t = await getTranslations({ locale, namespace: 'wallet' });
  return (
    <div className="flex flex-col gap-1">
      <Link
        href="/real/wallet"
        className="-ms-2 inline-flex min-h-touch items-center gap-1 self-start rounded-full ps-1 pe-3 font-semibold text-primary print:hidden"
      >
        <ChevronLeft aria-hidden="true" className="size-5 ltr:rotate-180" />
        {t('backToWallet')}
      </Link>
      <h1 id={id} className="text-2xl font-semibold">
        {title}
      </h1>
      {children}
    </div>
  );
}
