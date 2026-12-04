'use client';

import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';

import { timeLeft } from '@/lib/trades/join';

const everySecond = (tick: () => void) => {
  const id = setInterval(tick, 1000);
  return () => clearInterval(id);
};
const nowInSeconds = () => Math.floor(Date.now() / 1000);
const notYetKnown = () => null;

/**
 * A countdown to `target`, updated every second. The server does not render it (its clock
 * and the person's differ), so it appears once the page runs in the browser.
 */
export function TimeLeft({ target }: { target: string }) {
  const t = useTranslations('trades.card');
  const now = useSyncExternalStore(everySecond, nowInSeconds, notYetKnown);
  if (now === null) return <span className="tabular-nums">—</span>;
  const left = timeLeft(target, now * 1000);
  if (!left) return <bdi className="tabular-nums">00:00:00</bdi>;
  return (
    <bdi className="tabular-nums">
      {left.days > 0 ? t('dayAndTime', { days: left.days, time: left.time }) : left.time}
    </bdi>
  );
}
