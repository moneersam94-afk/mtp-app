import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';

import { RealBadge } from '@/components/casino/real-badge';
import { VerifyForm } from '@/components/casino/verify-form';
import { Notice } from '@/components/ui/display';
import { Link } from '@/i18n/navigation';
import { hundredthsText } from '@/lib/casino/roll';
import { TradingDecimal as D } from '@/lib/money/trading';
import { screens } from '@/lib/navigation';
import { readLocale } from '@/lib/read-locale';
import { supabaseServer } from '@/lib/supabase/server';

type Props = PageProps<'/[locale]/real/casino/verify'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'casino.verify' });
  return { title: t('title') };
}

/** Checks one real round, or any seeds typed in by hand. `?round=12` fills the form from that round. */
export default async function Page({ params, searchParams }: Props) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'casino.verify' });
  const { casino } = await getMessages();
  const { round } = await searchParams;
  const id = typeof round === 'string' && /^\d{1,15}$/.test(round) ? Number(round) : null;

  // The newest round below id + 1 is that round itself when it exists and is the caller's.
  const found =
    id === null
      ? null
      : ((
          await (
            await supabaseServer()
          ).rpc('get_my_casino_real_rounds', { p_limit: 1, p_before: id + 1 })
        ).data?.[0] ?? null);
  const mine = found?.id === id ? found : null;

  return (
    <>
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <RealBadge />
      <p className="text-muted-foreground">{t('intro')}</p>
      {round !== undefined && !mine && <Notice kind="error" title={t('notFound')} />}
      {mine && !mine.server_seed && (
        <Notice title={t('notRevealed')}>
          <Link href={screens.realCasino} className="font-semibold underline underline-offset-4">
            {t('toSeeds')}
          </Link>
        </Notice>
      )}
      <NextIntlClientProvider messages={{ casino }}>
        <VerifyForm
          // A different round is a different form.
          key={mine?.id ?? 'manual'}
          initial={{
            game: mine?.game === 'rise' || mine?.game === 'wheel' ? mine.game : 'roll',
            serverSeed: mine?.server_seed ?? '',
            clientSeed: mine?.client_seed ?? '',
            nonce: mine ? String(mine.nonce) : '',
            over: mine?.roll_over ?? false,
            threshold: mine?.game === 'roll' ? hundredthsText(mine.threshold) : '',
            target: mine?.game === 'rise' ? D(mine.rise_target).toFixed() : '',
            edge: mine?.game === 'rise' ? D(mine.rise_edge).toFixed() : '',
            segments:
              mine?.game === 'wheel'
                ? mine.wheel_segments.map((m) => D(m).toFixed()).join(', ')
                : '',
          }}
          recorded={
            mine
              ? {
                  hash: mine.server_seed_hash,
                  won: mine.won,
                  key:
                    mine.game === 'rise'
                      ? mine.rise_stop
                      : mine.game === 'wheel'
                        ? String(mine.wheel_segment)
                        : String(mine.result),
                }
              : null
          }
        />
      </NextIntlClientProvider>
    </>
  );
}
