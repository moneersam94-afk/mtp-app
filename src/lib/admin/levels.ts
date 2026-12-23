import { notFound } from 'next/navigation';

import { supabaseServer } from '@/lib/supabase/server';
import type { Database } from '@/types/database';

import type { SettingRow } from './level-settings';

export type JoiningReward =
  Database['public']['Functions']['admin_list_joining_rewards']['Returns'][number];
export type MemberStanding =
  Database['public']['Functions']['admin_get_member_standing']['Returns'][number];
export type MemberChange =
  Database['public']['Functions']['admin_list_member_changes']['Returns'][number];

/** The joining-reward lists the admin can ask for; no choice means the review queue and held. */
export const REWARD_FILTERS = ['released', 'reversed', 'unpaid'] as const;
export type RewardFilter = (typeof REWARD_FILTERS)[number];

export function readRewardFilter(value: unknown): RewardFilter | null {
  return (REWARD_FILTERS as readonly unknown[]).includes(value) ? (value as RewardFilter) : null;
}

/** Every setting by key, and the joining rewards. Anyone without the permission gets "not found". */
export async function loadLevelsAdmin(filter: RewardFilter | null) {
  const supabase = await supabaseServer();
  const [settings, rewards] = await Promise.all([
    supabase.rpc('get_settings'),
    supabase.rpc('admin_list_joining_rewards', filter ? { p_status: filter } : {}),
  ]);
  if (settings.error?.code === '42501' || rewards.error?.code === '42501') notFound();
  const rows: Record<string, SettingRow> = {};
  for (const row of settings.data ?? []) rows[row.key] = row as unknown as SettingRow;
  return {
    rows,
    rewards: rewards.data ?? [],
    failed: Boolean(settings.error),
    rewardsFailed: Boolean(rewards.error),
  };
}

/** A subscriber's level, rank and their history. Failure leaves the rest of the page alone. */
export async function loadMemberStanding(userId: string) {
  const supabase = await supabaseServer();
  const [standing, changes] = await Promise.all([
    supabase.rpc('admin_get_member_standing', { p_user: userId }),
    supabase.rpc('admin_list_member_changes', { p_user: userId }),
  ]);
  return {
    standing: standing.data?.[0] ?? null,
    changes: changes.data ?? [],
    failed: Boolean(standing.error || changes.error || !standing.data?.[0]),
  };
}
