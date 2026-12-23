import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { CasinoCorrectionForm } from '@/components/admin/casino-actions';
import { Notice } from '@/components/ui/display';
import { Group, Row } from '@/components/ui/list';
import { LocalTime } from '@/components/wallet/local-time';
import { Link } from '@/i18n/navigation';
import { loadCasinoRound } from '@/lib/admin/casino';
import { decimalText } from '@/lib/admin/house-settings';
import { readLocale } from '@/lib/read-locale';

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/admin/casino/rounds/[id]'>): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'admin' });
  return { title: t('casino.round.title') };
}

/** Whether a time from the database is still ahead. */
function isAhead(iso: string | null): boolean {
  return iso !== null && new Date(iso).getTime() > Date.now();
}

function roundId(value: string): number {
  if (!/^[1-9][0-9]{0,15}$/.test(value)) notFound();
  return Number(value);
}

/** A number from the database, left to right in both languages. */
const N = ({ value, suffix = '' }: { value: string | number | null; suffix?: string }) => (
  <bdi dir="ltr" className="tabular-nums">
    {decimalText(value === null ? null : String(value))}
    {value !== null && value !== '' ? suffix : ''}
  </bdi>
);

// One real round in full, for a dispute (rules §10): the bet, the result and the seeds, and the
// correction (or the form for one while the window is open).
export default async function Page({ params }: PageProps<'/[locale]/admin/casino/rounds/[id]'>) {
  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'admin.casino' });
  const { admin, auth } = await getMessages();
  const { round, failed } = await loadCasinoRound(roundId((await params).id));
  if (!round && !failed) notFound();

  const back = (
    <Link href="/admin/casino" className="text-tint underline underline-offset-4">
      {t('round.back')}
    </Link>
  );
  if (failed || !round) {
    return (
      <>
        {back}
        <Notice kind="error" title={t('loadFailed')} />
      </>
    );
  }

  const corrected = round.correction_id !== null;
  const open = !corrected && isAhead(round.correctable_until);

  return (
    <>
      {back}
      <h1 className="text-xl font-semibold">
        {t('round.heading', { id: round.id, game: t(`games.names.${round.game as 'roll'}`) })}
      </h1>
      <Group title={t('round.round')}>
        <Row label={t('round.player')}>
          <bdi dir="ltr">{round.username}</bdi>
        </Row>
        <Row label={t('round.time')}>
          <LocalTime iso={round.created_at} locale={locale} />
        </Row>
        <Row label={t('round.bet')}>
          <N value={round.bet} />
        </Row>
        <Row label={t('round.payout')}>
          <N value={round.payout} />
        </Row>
        <Row label={t('round.won')}>{round.won ? t('round.yes') : t('round.no')}</Row>
        <Row label={t('round.multiplier')}>
          <N value={round.multiplier} suffix="×" />
        </Row>
        <Row label={t('round.winChance')}>
          <N value={round.win_chance} suffix="%" />
        </Row>
        <Row label={t('round.result')}>
          <N value={round.result} />
        </Row>
        {round.threshold !== null && (
          <Row label={t('round.threshold')}>
            <N value={round.threshold} />
          </Row>
        )}
        {round.roll_over !== null && (
          <Row label={t('round.rollOver')}>{round.roll_over ? t('round.yes') : t('round.no')}</Row>
        )}
        {round.rise_target !== null && (
          <Row label={t('round.riseTarget')}>
            <N value={round.rise_target} suffix="×" />
          </Row>
        )}
        {round.rise_stop !== null && (
          <Row label={t('round.riseStop')}>
            <N value={round.rise_stop} suffix="×" />
          </Row>
        )}
        {round.wheel_table_id !== null && (
          <Row label={t('round.wheelTable')}>
            <N value={round.wheel_table_id} />
          </Row>
        )}
        {round.wheel_segment !== null && (
          <Row label={t('round.wheelSegment')}>
            <N value={round.wheel_segment} />
          </Row>
        )}
      </Group>

      <Group title={t('round.seeds')}>
        <Row label={t('round.serverSeedHash')}>
          <bdi dir="ltr" className="font-mono text-sm">
            {round.server_seed_hash}
          </bdi>
        </Row>
        <Row label={t('round.serverSeed')}>
          {round.server_seed ? (
            <bdi dir="ltr" className="font-mono text-sm">
              {round.server_seed}
            </bdi>
          ) : (
            <span className="text-muted-foreground">{t('round.serverSeedHidden')}</span>
          )}
        </Row>
        <Row label={t('round.clientSeed')}>
          <bdi dir="ltr" className="font-mono text-sm">
            {round.client_seed}
          </bdi>
        </Row>
        <Row label={t('round.nonce')}>
          <N value={round.nonce} />
        </Row>
        <Row label={t('round.seedPair')}>
          <N value={round.seed_id} />
        </Row>
      </Group>

      <NextIntlClientProvider messages={{ admin, auth }}>
        <section
          aria-labelledby="round-correction"
          className="flex flex-col gap-3 rounded-2xl bg-card p-5"
        >
          <h2 id="round-correction" className="text-lg font-semibold">
            {t('round.correction.title')}
          </h2>
          {corrected ? (
            <Notice
              title={t('round.correction.done', { truePayout: decimalText(round.true_payout) })}
            >
              <Link href="/admin/casino" className="text-tint underline underline-offset-4">
                {t('round.correction.seeList')}
              </Link>
            </Notice>
          ) : open ? (
            <>
              <p className="text-sm text-muted-foreground">
                {t('round.correction.until')}{' '}
                <LocalTime iso={round.correctable_until as string} locale={locale} />
              </p>
              <CasinoCorrectionForm round={round.id} />
            </>
          ) : (
            <p className="text-muted-foreground">{t('round.correction.closed')}</p>
          )}
        </section>
      </NextIntlClientProvider>
    </>
  );
}
