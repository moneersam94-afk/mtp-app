import { ArrowDownToLine, ArrowUpFromLine, Crown, Dices, Trophy } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { LogoMark, LogoTile, Logo, Wordmark } from '@/components/brand/logo';
import { ThemeSwitch } from '@/components/brand/theme-switch';
import { ProfitLoss } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { SpaceBadge } from '@/components/ui/display';
import type { Locale } from '@/i18n/routing';
import { parseUsdt } from '@/lib/money';
import { cn } from '@/lib/utils';

function Block({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl bg-card p-5 lg:p-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Swatch({ swatch, name, use }: { swatch: string; name: string; use: string }) {
  return (
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className={cn('size-12 shrink-0 rounded-xl border', swatch)} />
      <div className="flex min-w-0 flex-col">
        <span className="font-semibold">{name}</span>
        <span className="text-sm text-muted-foreground">{use}</span>
      </div>
    </div>
  );
}

// At 320 px with text at 200% even the name alone is wider than the card: there it may break.
const fitsNarrow = 'whitespace-normal wrap-anywhere';

const levels = [
  ['bronze', 'bg-level-bronze'],
  ['silver', 'bg-level-silver'],
  ['goldLevel', 'bg-level-gold'],
  ['platinum', 'bg-level-platinum'],
  ['diamond', 'bg-level-diamond'],
] as const;

/** The King4Trade identity at a glance, for the owner's review. */
export async function IdentityPreview({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: 'brand' });
  const space = await getTranslations({ locale, namespace: 'spaces' });

  return (
    <div className="flex rise-stagger flex-col gap-6">
      <header className="flex flex-col gap-4">
        <Logo
          markClassName="size-12"
          className="flex-wrap text-xl"
          wordmarkClassName={fitsNarrow}
        />
        <div className="flex max-w-2xl flex-col gap-2">
          <h1 className="text-2xl font-semibold">{t('title')}</h1>
          <p className="text-muted-foreground">{t('intro')}</p>
        </div>
        <ThemeSwitch className="flex-wrap self-start" />
      </header>

      <Block title={t('logo')} note={t('logoNote')}>
        <div className="flex flex-wrap items-center gap-6">
          <LogoTile className="size-24 rounded-2xl" />
          <LogoTile />
          <LogoMark className="size-16 text-primary" title="King4Trade" />
          <LogoMark className="size-16 text-foreground" />
          <Wordmark className={cn('text-2xl', fitsNarrow)} />
        </div>
      </Block>

      <Block title={t('wallet')}>
        <div className="hero-card flex max-w-md flex-col gap-5 rounded-2xl p-6 shadow-floating">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <span className="text-sm text-on-hero-secondary">{t('walletBalance')}</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-on-hero/15 px-3 py-1 text-xs font-semibold">
              <Crown aria-hidden="true" className="size-4 text-gold-shine" />
              {t('silver')}
            </span>
          </div>
          <bdi dir="ltr" className="amount-hero font-semibold tabular-nums">
            2,142.50 <span className="text-base text-on-hero-secondary">USDT</span>
          </bdi>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div className="flex flex-col">
              <span className="text-on-hero-secondary">{t('walletAvailable')}</span>
              <bdi dir="ltr" className="font-semibold tabular-nums">
                1,142.50
              </bdi>
            </div>
            <div className="flex flex-col">
              <span className="text-on-hero-secondary">{t('walletInTrades')}</span>
              <bdi dir="ltr" className="font-semibold tabular-nums">
                1,000.00
              </bdi>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <div className="h-1.5 overflow-hidden rounded-full bg-on-hero/20">
              <div className="h-full w-2/3 rounded-full bg-gold-shine" />
            </div>
            <span className="text-xs text-on-hero-secondary">{t('levelProgress')}</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <span className="inline-flex min-h-11 pressable items-center justify-center gap-2 rounded-xl bg-on-hero font-semibold text-tint">
              <ArrowDownToLine aria-hidden="true" className="size-5" />
              {t('deposit')}
            </span>
            <span className="inline-flex min-h-11 pressable items-center justify-center gap-2 rounded-xl bg-on-hero/15 font-semibold">
              <ArrowUpFromLine aria-hidden="true" className="size-5" />
              {t('withdraw')}
            </span>
          </div>
        </div>
      </Block>

      <Block title={t('palette')} note={t('paletteNote')}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Swatch swatch="bg-tint" name={t('indigo')} use={t('indigoUse')} />
          <Swatch swatch="bg-gold-shine" name={t('gold')} use={t('goldUse')} />
          <div data-space="demo">
            <Swatch swatch="bg-tint" name={t('demo')} use={t('demoUse')} />
          </div>
          <Swatch swatch="bg-background" name={t('neutral')} use={t('neutralUse')} />
        </div>
        <div className="flex flex-wrap items-center gap-6">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">{t('profit')}</span>
            <ProfitLoss value={parseUsdt('42.5')} />
          </span>
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">{t('loss')}</span>
            <ProfitLoss value={parseUsdt('-30')} />
          </span>
          <span className="flex items-center gap-2 text-gold">
            <Trophy aria-hidden="true" className="size-5" />
            <span className="font-semibold">+25 USDT</span>
          </span>
        </div>
      </Block>

      <Block title={t('levels')}>
        <div className="flex flex-wrap gap-3">
          {levels.map(([name, swatch]) => (
            <span
              key={name}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-muted px-3 font-semibold"
            >
              <span aria-hidden="true" className={cn('size-3 rounded-full', swatch)} />
              {t(name)}
            </span>
          ))}
        </div>
      </Block>

      <Block title={t('buttons')}>
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          {(['real', 'demo'] as const).map((item) => (
            <div key={item} data-space={item} className="flex flex-col gap-3">
              <span className="flex">
                <SpaceBadge>{space(`${item}Badge`)}</SpaceBadge>
              </span>
              <Button size="large">{t('primary')}</Button>
              <Button variant="secondary">{t('secondary')}</Button>
              <p className="font-semibold text-primary">{t('typeSample')}</p>
            </div>
          ))}
        </div>
      </Block>

      <section
        data-surface="casino"
        className="flex flex-col gap-4 rounded-2xl bg-background p-6 text-foreground"
      >
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">{t('casino')}</h2>
          <p className="text-sm text-muted-foreground">{t('casinoNote')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-card p-4">
          <Dices aria-hidden="true" className="size-10 text-gold-shine" />
          <bdi dir="ltr" className="text-xl font-semibold text-gold tabular-nums">
            × 2.00
          </bdi>
          <span className="ms-auto inline-flex min-h-11 items-center rounded-full bg-gold-shine px-6 font-semibold text-background">
            {t('casinoPlay')}
          </span>
        </div>
      </section>

      <Block title={t('type')}>
        <p className="text-2xl font-semibold">{t('typeSample')}</p>
        <p className="text-lg">{t('typeSample')}</p>
        <p className="text-muted-foreground">{t('typeSample')}</p>
      </Block>

      <Block title={t('motion')} note={t('motionNote')}>
        <div className="flex flex-wrap gap-3">
          <Button>{t('primary')}</Button>
          <LogoTile />
        </div>
      </Block>
    </div>
  );
}
