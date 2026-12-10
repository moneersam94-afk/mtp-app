import { notFound } from 'next/navigation';

import type { AdminChallenge, ChallengeView } from '@/lib/challenges';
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
