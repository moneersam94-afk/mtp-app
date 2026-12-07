import { Wallet } from 'lucide-react';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { LanguageSwitch } from '@/components/shell/language-switch';
import { Amount, ProfitLoss } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import {
  DataTable,
  Disclosure,
  EmptyState,
  Notice,
  Progress,
  Skeleton,
  SpaceBadge,
  Tag,
} from '@/components/ui/display';
import {
  Checkbox,
  ChoiceGroup,
  CodeField,
  Radio,
  SelectField,
  Switch,
  TextAreaField,
  TextField,
} from '@/components/ui/field';
import { Group, Row } from '@/components/ui/list';
import { TabView } from '@/components/ui/overlay';
import { SpaceContainer } from '@/components/ui/space-container';
import { isDesignPageAvailable } from '@/lib/design-page';
import { parseUsdt } from '@/lib/money';
import { spaces } from '@/lib/navigation';
import { readLocale } from '@/lib/read-locale';

import { BusyButton, ConfirmExample, MenuExample, SheetExample } from './examples';
import { IdentityPreview } from './identity';

type Props = PageProps<'/[locale]/design'>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getTranslations({ locale: await readLocale(params), namespace: 'design' });
  return { title: t('title') };
}

const typeScale = ['text-2xl', 'text-xl', 'text-lg', 'text-base', 'text-sm', 'text-xs'] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-lg font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** A catalog of every component, for review and for the automated checks. */
export default async function DesignPage({ params }: Props) {
  if (!isDesignPageAvailable(process.env.APP_ENV)) notFound();

  const locale = await readLocale(params);
  const t = await getTranslations({ locale, namespace: 'design' });
  const space = await getTranslations({ locale, namespace: 'spaces' });
  const { design, language, money, theme } = await getMessages();

  return (
    <NextIntlClientProvider messages={{ design, language, money, theme }}>
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-8 p-4 lg:p-8">
        <IdentityPreview locale={locale} />

        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex max-w-2xl flex-col gap-2">
            <h2 className="text-2xl font-semibold">{t('title')}</h2>
            <p className="text-muted-foreground">{t('intro')}</p>
          </div>
          <LanguageSwitch className="inline-flex min-h-11 pressable items-center rounded-md px-2 hover:bg-muted" />
        </header>

        <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
          {spaces.map((item) => (
            <SpaceContainer key={item} space={item} className="flex min-w-0 flex-col gap-8">
              <h2 className="flex">
                <SpaceBadge>{space(`${item}Badge`)}</SpaceBadge>
              </h2>

              <Section title={t('type')}>
                <div className="flex flex-col gap-2 rounded-xl bg-card p-4">
                  {typeScale.map((size) => (
                    <p key={size} className={size}>
                      {t('typeSample')}
                    </p>
                  ))}
                  <p className="text-muted-foreground">
                    <bdi>{t('longName')}</bdi>
                  </p>
                </div>
              </Section>

              <Section title={t('amounts')}>
                <div>
                  <p className="text-sm text-muted-foreground">{t('total')}</p>
                  <Amount size="hero" value={parseUsdt('2142.5')} />
                </div>
                <Group>
                  <Row label={t('available')}>
                    <Amount value={parseUsdt('1042.5')} />
                  </Row>
                  <Row label={t('inTrades')} note={t('note')}>
                    <Amount value={parseUsdt('1000')} />
                  </Row>
                  <Row label={t('pending')}>
                    <Amount value={parseUsdt('100')} />
                  </Row>
                </Group>
                <Group>
                  <Row label={t('profitRow')}>
                    <ProfitLoss value={parseUsdt('42.5')} />
                  </Row>
                  <Row label={t('lossRow')}>
                    <ProfitLoss value={parseUsdt('-30')} />
                  </Row>
                  <Row label={t('zeroRow')}>
                    <ProfitLoss value={parseUsdt('0')} />
                  </Row>
                </Group>
                <div>
                  <p className="text-sm text-muted-foreground">{t('longRow')}</p>
                  <Amount size="hero" value={parseUsdt('-99999999999999.999999')} />
                </div>
              </Section>

              <Section title={t('buttons')}>
                <Button size="large">{t('primary')}</Button>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary">{t('secondary')}</Button>
                  <Button variant="plain">{t('plain')}</Button>
                  <Button variant="destructive">{t('destructive')}</Button>
                  <Button variant="secondary" disabled>
                    {t('disabled')}
                  </Button>
                  <BusyButton label={t('startBusy')} busyLabel={t('busy')} />
                </div>
              </Section>

              <Section title={t('fields')}>
                <CodeField
                  label={t('amountLabel')}
                  hint={t('amountHint')}
                  inputMode="decimal"
                  defaultValue="1000.50"
                />
                <CodeField
                  label={t('amountLabel')}
                  error={t('amountError')}
                  inputMode="decimal"
                  defaultValue="5"
                />
                <CodeField label={t('codeLabel')} />
                <TextField label={t('nameLabel')} autoComplete="name" disabled />
                <SelectField label={t('selectLabel')}>
                  <option>XAU/USD</option>
                  <option>BTC/USDT</option>
                </SelectField>
                <TextAreaField label={t('notesLabel')} />
                <ChoiceGroup legend={t('choiceLegend')}>
                  <Radio name={`how-${item}`} label={t('choiceCode')} defaultChecked />
                  <Radio name={`how-${item}`} label={t('choiceAuto')} />
                </ChoiceGroup>
                <Checkbox label={t('agree')} defaultChecked />
                <Group>
                  <Switch label={t('switchLabel')} defaultChecked />
                  <Switch label={t('switchLabel')} />
                  <Switch label={t('switchOff')} disabled />
                </Group>
              </Section>

              <Section title={t('status')}>
                <Notice title={t('infoTitle')}>{t('infoText')}</Notice>
                <Notice kind="error" title={t('errorTitle')}>
                  {t('errorText')}
                </Notice>
                <EmptyState
                  icon={Wallet}
                  title={t('emptyTitle')}
                  text={t('emptyText')}
                  action={<Button variant="secondary">{t('emptyAction')}</Button>}
                />
                <Progress label={t('progress')} value={2} max={5} text={t('progressText')} />
                <div role="status" aria-label={t('loading')} className="flex flex-col gap-2">
                  <Skeleton className="w-full" />
                  <Skeleton className="w-2/3" />
                </div>
                <div>
                  <Tag>{t('tag')}</Tag>
                </div>
                <Group>
                  <Disclosure summary={t('disclosure')}>{t('disclosureText')}</Disclosure>
                </Group>
              </Section>

              <Section title={t('overlays')}>
                <div className="flex flex-wrap gap-2">
                  <SheetExample />
                  <ConfirmExample />
                  <MenuExample />
                </div>
                <TabView
                  label={t('tabsLabel')}
                  tabs={(['tabAll', 'tabDeposits', 'tabTrades'] as const).map((id) => ({
                    id,
                    label: t(id),
                    content: <p>{t('tabText', { name: t(id) })}</p>,
                  }))}
                />
              </Section>

              <Section title={t('table')}>
                <DataTable
                  caption={`${t('table')}: ${space(`${item}Badge`)}`}
                  columns={[
                    { key: 'type', label: t('colType') },
                    { key: 'date', label: t('colDate'), date: true },
                    { key: 'amount', label: t('colAmount'), numeric: true },
                  ]}
                  rows={[
                    {
                      id: '1',
                      cells: {
                        type: t('deposit'),
                        date: <bdi>2026-11-30</bdi>,
                        amount: <Amount value={parseUsdt('1000')} />,
                      },
                    },
                    {
                      id: '2',
                      cells: {
                        type: t('profitRow'),
                        date: <bdi>2026-11-30</bdi>,
                        amount: <ProfitLoss value={parseUsdt('42.5')} />,
                      },
                    },
                    {
                      id: '3',
                      cells: {
                        type: t('lossRow'),
                        date: <bdi>2026-11-29</bdi>,
                        amount: <ProfitLoss value={parseUsdt('-12400.123456')} />,
                      },
                    },
                  ]}
                />
              </Section>
            </SpaceContainer>
          ))}
        </div>
      </main>
    </NextIntlClientProvider>
  );
}
