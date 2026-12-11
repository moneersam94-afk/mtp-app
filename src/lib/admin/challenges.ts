import { notFound } from 'next/navigation';

import { readDemoHold, type AdminChallenge, type ChallengeView } from '@/lib/challenges';
import { supabaseServer } from '@/lib/supabase/server';

/**
 * Every challenge, or one. Anyone without challenges.manage gets "not found", so the admin
 * area does not announce itself.
 */
export async function loadAdminChallenges(id?: number) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc(
    'admin_list_challenges',
    id === undefined ? {} : { p_id: id },
  );
  if (error?.code === '42501') notFound();
  return {
    challenges: (data ?? []).map((row) => row.challenge as unknown as AdminChallenge),
    failed: Boolean(error),
  };
}

/**
 * Minutes a demo position must stay open to count in a challenge task; null while the admin
 * has not set it, which keeps demo tasks locked (step 9d-2).
 */
export async function loadDemoChallengeHold(): Promise<number | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.rpc('get_demo_challenge_rules');
  return readDemoHold(data);
}

/** The user's card for a challenge the admin is building: nothing counted yet. */
export function previewOf(challenge: AdminChallenge): ChallengeView {
  return {
    id: challenge.id,
    title_ar: challenge.title_ar,
    title_en: challenge.title_en,
    description_ar: challenge.description_ar,
    description_en: challenge.description_en,
    icon: challenge.icon,
    starts_at: challenge.starts_at,
    ends_at: challenge.ends_at,
    reward: challenge.reward,
    state: 'preview',
    tasks: challenge.tasks.map((task) => ({ ...task, progress: 0 })),
  };
}

export type MarketingBudget = {
  monthly: string | null;
  spent: string;
  reserved: string;
  free: string | null;
  month_start: string;
};

/** The monthly marketing budget and what this month's prizes and challenges use of it. */
export async function loadMarketingBudget() {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('admin_marketing_budget');
  if (error?.code === '42501') notFound();
  return { budget: (data?.[0] ?? null) as MarketingBudget | null, failed: Boolean(error) };
}

export type ChallengePrize = {
  id: number;
  username: string | null;
  amount: string;
  status: 'paid' | 'pending' | 'released' | 'cancelled';
  awarded_at: string;
  expires_at: string | null;
};

/** A challenge's winners, newest first. */
export async function loadChallengePrizes(id: number) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('admin_list_challenge_prizes', { p_challenge_id: id });
  return { prizes: (data ?? []) as ChallengePrize[], failed: Boolean(error) };
}
