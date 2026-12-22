// Responsible-play helpers (docs/rules/casino.md §6–§7). Display only: the database enforces
// every limit, break and exclusion. Durations are whole numbers; no floats.

export type DurationUnit = 'years' | 'months' | 'weeks' | 'days' | 'hours' | 'minutes';
export type DurationPart = { unit: DurationUnit; count: number };

const ISO_DURATION = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/;
const UNITS: DurationUnit[] = ['years', 'months', 'weeks', 'days', 'hours', 'minutes'];

/** 'P1D' or 'PT30M' as parts; null for 'permanent' or anything that is not a duration. */
export function durationParts(iso: string): DurationPart[] | null {
  const match = ISO_DURATION.exec(iso);
  if (!match || iso === 'P' || iso.endsWith('T')) return null;
  const parts = UNITS.flatMap((unit, index) => {
    const count = Number(match[index + 1] ?? 0);
    return count > 0 ? [{ unit, count }] : [];
  });
  return parts.length > 0 ? parts : null;
}

/** A number of minutes as hours and minutes (150 → 2 hours 30 minutes). */
export function minutesParts(total: number): DurationPart[] {
  const minutes = Math.max(0, Math.floor(total));
  const parts: DurationPart[] = [];
  if (minutes >= 60) parts.push({ unit: 'hours', count: Math.floor(minutes / 60) });
  if (minutes % 60 > 0 || minutes === 0) parts.push({ unit: 'minutes', count: minutes % 60 });
  return parts;
}

/** Whole minutes from `iso` until `now`, never negative. */
export function minutesSince(iso: string, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000));
}

/** When a break or exclusion of this length would end if it started at `from` (UTC calendar). */
export function endsAt(from: Date, iso: string): Date | null {
  const parts = durationParts(iso);
  if (!parts) return null;
  const end = new Date(from);
  for (const { unit, count } of parts) {
    if (unit === 'years') end.setUTCFullYear(end.getUTCFullYear() + count);
    else if (unit === 'months') end.setUTCMonth(end.getUTCMonth() + count);
    else if (unit === 'weeks') end.setUTCDate(end.getUTCDate() + count * 7);
    else if (unit === 'days') end.setUTCDate(end.getUTCDate() + count);
    else if (unit === 'hours') end.setTime(end.getTime() + count * 3_600_000);
    else end.setTime(end.getTime() + count * 60_000);
  }
  return end;
}
