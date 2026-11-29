'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { CodeField } from '@/components/ui/field';
import { ConfirmDialog, Menu, Sheet } from '@/components/ui/overlay';

export function BusyButton({ label, busyLabel }: { label: string; busyLabel: string }) {
  const [busy, setBusy] = useState(false);
  const [presses, setPresses] = useState(0);

  return (
    <Button
      variant="secondary"
      busy={busy}
      data-presses={presses}
      onClick={() => {
        setPresses((count) => count + 1);
        setBusy(true);
      }}
    >
      {busy ? busyLabel : label}
    </Button>
  );
}

export function SheetExample() {
  const t = useTranslations('design');

  return (
    <Sheet
      trigger={<Button variant="secondary">{t('openSheet')}</Button>}
      title={t('sheetTitle')}
      description={t('sheetText')}
      closeLabel={t('close')}
    >
      <CodeField label={t('amountLabel')} hint={t('amountHint')} inputMode="decimal" />
      <Button size="large">{t('primary')}</Button>
    </Sheet>
  );
}

export function ConfirmExample() {
  const t = useTranslations('design');
  const [done, setDone] = useState(false);

  return (
    <>
      <ConfirmDialog
        trigger={<Button variant="secondary">{t('openConfirm')}</Button>}
        title={t('confirmTitle')}
        text={t('confirmText')}
        cancelLabel={t('cancel')}
        confirmLabel={t('confirm')}
        destructive
        onConfirm={() => setDone(true)}
      />
      <p role="status" className="sr-only">
        {done && t('confirmed')}
      </p>
    </>
  );
}

export function MenuExample() {
  const t = useTranslations('design');
  const [choice, setChoice] = useState<string | null>(null);
  const item = (id: 'copy' | 'export' | 'report', destructive = false) => ({
    id,
    label: t(id),
    destructive,
    onSelect: () => setChoice(t(id)),
  });

  return (
    <>
      <Menu
        trigger={<Button variant="secondary">{t('openMenu')}</Button>}
        items={[item('copy'), item('export'), item('report', true)]}
      />
      <p role="status" className="sr-only">
        {choice && t('chosen', { choice })}
      </p>
    </>
  );
}
