import { getTranslations } from 'next-intl/server';
import QRCode from 'qrcode';

import { Notice } from '@/components/ui/display';
import type { Locale } from '@/i18n/routing';
import { supabaseServer } from '@/lib/supabase/server';

import { CopyText } from './copy-text';

/**
 * The user's own deposit address (task 1.3). The database gives it only while deposits are
 * open, so nobody sends money before the platform can take it.
 */
export async function DepositAddress({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: 'wallet.deposit' });
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_my_deposit_address');
  const address = data?.[0]?.address;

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
        <p>{t('intro')}</p>
        <div className="flex flex-col gap-2 rounded-xl bg-card p-4">
          {/* An SVG made here from the address; next/image adds nothing. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/svg+xml;utf8,${encodeURIComponent(qr)}`}
            alt={t('qrAlt')}
            width={200}
            height={200}
            className="self-center rounded-md"
            data-testid="deposit-qr"
          />
          <p className="text-sm text-muted-foreground">{t('network')}</p>
          <p dir="ltr" className="font-mono break-all select-all" data-testid="deposit-address">
            {address}
          </p>
          <div>
            <CopyText value={address} label={t('copy')} done={t('copied')} />
          </div>
        </div>
        <Notice kind="error" title={t('warningTitle')}>
          {t('warning')}
        </Notice>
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
    <section aria-labelledby="deposit-title" className="flex flex-col gap-4">
      <h2 id="deposit-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      {body}
    </section>
  );
}
