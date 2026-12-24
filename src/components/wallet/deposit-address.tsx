import { getTranslations } from 'next-intl/server';
import QRCode from 'qrcode';

import { Notice } from '@/components/ui/display';
import type { Locale } from '@/i18n/routing';
import { supabaseServer } from '@/lib/supabase/server';

import { walletConnectProject, web3DirectDepositEnabled } from '@/lib/auth/web3-settings';
import { DirectDeposit } from './direct-deposit';
import { CopyText } from './copy-text';
import { GroupedAddress } from './grouped-address';

/**
 * The user's own deposit address (task 1.3). The database gives it only while deposits are
 * open, so nobody sends money before the platform can take it.
 */
export async function DepositAddress({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: 'wallet.deposit' });
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_my_deposit_address');
  const address = data?.[0]?.address;
  const [wallet, minimum] = address
    ? await Promise.all([
        web3DirectDepositEnabled() ? supabase.rpc('get_my_web3_wallet') : null,
        supabase.rpc('get_my_web3_deposit_minimum'),
      ])
    : [null, null];
  // A minimum of 0 is no minimum: nothing about one is shown. Unknown counts as having one.
  const hasMinimum = Number(minimum?.data ?? 1) !== 0;

  let body;
  if (address) {
    // Black on white with a quiet zone, the way every scanner reads it, whatever the theme.
    const qr = await QRCode.toString(address, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
    });
    body = (
      <>
        <p className="text-muted-foreground">{t('intro')}</p>
        <div className="flex flex-col gap-4 rounded-2xl bg-card p-5">
          {/* An SVG made here from the address; next/image adds nothing. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/svg+xml;utf8,${encodeURIComponent(qr)}`}
            alt={t('qrAlt')}
            width={200}
            height={200}
            className="self-center rounded-xl"
            data-testid="deposit-qr"
          />
          <p className="self-center rounded-full bg-muted px-3 py-1 text-center text-sm font-semibold">
            {t('network')}
          </p>
          <p
            dir="ltr"
            className="rounded-xl bg-muted p-3 text-center text-lg select-all"
            data-testid="deposit-address"
          >
            <GroupedAddress address={address} />
          </p>
          <div className="flex flex-col">
            <CopyText value={address} label={t('copy')} done={t('copied')} />
          </div>
        </div>
        <Notice kind="error" title={t('warningTitle')}>
          {t('warning')}
          {hasMinimum && ` ${t('warningMinimum')}`}
        </Notice>
        {wallet?.data?.[0]?.address && minimum?.data && (
          <DirectDeposit
            linked={wallet.data[0].address}
            destination={address}
            projectId={walletConnectProject()}
            minimum={minimum.data}
          />
        )}
      </>
    );
  } else if (error?.code === 'PT503') {
    body = (
      <Notice
        title={error.message === 'This feature is not available yet' ? t('closed') : t('noAddress')}
      />
    );
  } else {
    body = <Notice kind="error" title={t('error')} />;
  }

  return (
    // The page's h1 (#deposit-title) names this section.
    <section aria-labelledby="deposit-title" className="flex flex-col gap-4">
      {body}
    </section>
  );
}
