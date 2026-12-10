'use client';

import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';

import { untilParts } from '@/lib/challenges';

const everyHalfMinute = (tick: () => void) => {
  const id = setInterval(tick, 30000);
  return () => clearInterval(id);
};
const nowInMinutes = () => Math.floor(Date.now() / 60000);
const notYetKnown = () => null;

/**
 * The time left until `target`, in days and hours, or hours and minutes. The server does
 * not render it (its clock and the person's differ). Needs the challenges.left messages.
 */
export function TimeUntil({ target }: { target: string }) {
  const t = useTranslations('challenges.left');
  const minute = useSyncExternalStore(everyHalfMinute, nowInMinutes, notYetKnown);
  if (minute === null) return <span className="tabular-nums">—</span>;
  const left = untilParts(target, minute * 60000);
  if (!left) return <span className="tabular-nums">{t('minutes', { m: 0 })}</span>;
  const values = { d: left.days, h: left.hours, m: left.minutes };
  const key = left.days > 0 ? 'days' : left.hours > 0 ? 'hours' : 'minutes';
  return <span className="tabular-nums">{t(key, values)}</span>;
}
