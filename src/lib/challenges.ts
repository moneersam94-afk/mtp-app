import type { Locale } from '@/i18n/routing';

/** The task templates the database accepts (supabase/migrations/..._challenges.sql). */
export const challengeTemplates = [
  'kyc_approved',
  'two_factor_on',
  'auto_participation_on',
  'invite_active',
  'lessons_completed',
  'quizzes_passed',
  'courses_completed',
  'learning_streak',
  'demo_positions_closed',
  'demo_positions_closed_sl',
  'demo_return_min',
  'demo_trades_joined',
  'competition_joined',
] as const;
export type ChallengeTemplate = (typeof challengeTemplates)[number];

/**
 * Tasks done in the demo (step 9d-2): the prize is real, the activity is not. They count
 * only the personal demo account, and a closed position only after the admin's holding time.
 */
export const demoTemplates: readonly ChallengeTemplate[] = [
  'demo_positions_closed',
  'demo_positions_closed_sl',
  'demo_return_min',
  'demo_trades_joined',
  'competition_joined',
];

export function isDemoTemplate(template: ChallengeTemplate): boolean {
  return demoTemplates.includes(template);
}

/** These count to more than one; the others are switches, done once. */
export const countedTemplates: readonly ChallengeTemplate[] = [
  'invite_active',
  'lessons_completed',
  'quizzes_passed',
  'courses_completed',
  'learning_streak',
  'demo_positions_closed',
  'demo_positions_closed_sl',
  'demo_return_min',
  'demo_trades_joined',
];

/** Its target is a whole percent, not a count. */
export const percentTemplates: readonly ChallengeTemplate[] = ['demo_return_min'];

/** The holding time in get_demo_challenge_rules' answer; null when it is not set. */
export function readDemoHold(data: unknown): number | null {
  if (typeof data !== 'object' || data === null) return null;
  const minutes = (data as { hold_minutes?: unknown }).hold_minutes;
  return typeof minutes === 'number' && Number.isInteger(minutes) && minutes > 0 ? minutes : null;
}

/** Where each task is done. */
export const templatePlace: Record<ChallengeTemplate, string> = {
  kyc_approved: '/account/settings/identity',
  two_factor_on: '/account/settings/security',
  auto_participation_on: '/real/trades',
  invite_active: '/account/team',
  lessons_completed: '/academy',
  quizzes_passed: '/academy',
  courses_completed: '/academy',
  learning_streak: '/academy',
  demo_positions_closed: '/demo/trading',
  demo_positions_closed_sl: '/demo/trading',
  demo_return_min: '/demo/trading',
  demo_trades_joined: '/demo/trades',
  competition_joined: '/demo/competition',
};

export const challengeIcons = [
  'trophy',
  'star',
  'target',
  'rocket',
  'flame',
  'gift',
  'medal',
  'zap',
] as const;
export type ChallengeIcon = (typeof challengeIcons)[number];

export const challengeSegments = ['everyone', 'non_depositors', 'level', 'rank'] as const;
export const segmentLevels = ['bronze', 'silver', 'gold', 'platinum', 'diamond'] as const;
export const segmentRanks = ['member', 'ambassador', 'gold_ambassador', 'partner'] as const;
export const challengeRepeats = ['none', 'weekly', 'monthly'] as const;
export const challengeStatuses = ['draft', 'published', 'paused', 'closed', 'cancelled'] as const;
export type ChallengeStatus = (typeof challengeStatuses)[number];

export type ChallengeState = 'active' | 'upcoming' | 'ended' | 'paused' | 'preview';

export type ChallengeTask = { template: ChallengeTemplate; target: number; progress: number };

/** One challenge as the user's card shows it. */
export type ChallengeView = {
  id: number;
  title_ar: string;
  title_en: string;
  description_ar: string;
  description_en: string;
  icon: string;
  starts_at: string;
  ends_at: string;
  reward: string;
  state: ChallengeState;
  tasks: ChallengeTask[];
};

/** The caller's prize in one challenge (get_my_challenge_prizes). */
export type ChallengePrizeView = {
  challenge_id: number;
  amount: string;
  status: 'paid' | 'pending' | 'released' | 'cancelled';
  expires_at: string | null;
};

/** A challenge as the admin reads it (admin_list_challenges). */
export type AdminChallenge = {
  id: number;
  title_ar: string;
  title_en: string;
  description_ar: string;
  description_en: string;
  icon: string;
  starts_at: string;
  ends_at: string;
  reward: string;
  segment: (typeof challengeSegments)[number];
  segment_value: string | null;
  max_winners: number | null;
  budget: string | null;
  repeat: (typeof challengeRepeats)[number];
  status: ChallengeStatus;
  published_at: string | null;
  created_at: string;
  tasks: { template: ChallengeTemplate; target: number }[];
};

/** The admin's text in the reader's language, or the other one when it is missing. */
export function localized(
  locale: Locale,
  row: { title_ar: string; title_en: string; description_ar: string; description_en: string },
) {
  const pick = (ar: string, en: string) => (locale === 'ar' ? ar || en : en || ar);
  return {
    title: pick(row.title_ar, row.title_en),
    description: pick(row.description_ar, row.description_en),
  };
}

/** Days, hours and minutes until a moment; null once it has passed. */
export function untilParts(target: string, now: number) {
  const ms = new Date(target).getTime() - now;
  if (ms <= 0) return null;
  const minutes = Math.floor(ms / 60000);
  return {
    days: Math.floor(minutes / 1440),
    hours: Math.floor((minutes % 1440) / 60),
    minutes: minutes % 60,
  };
}

/** The value of a datetime-local field for a UTC instant, in the person's own time. */
export function isoToLocalInput(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
