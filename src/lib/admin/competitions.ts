import { notFound } from 'next/navigation';

import type { AdminCompetition, CompetitionStanding } from '@/lib/competitions';
import { supabaseServer } from '@/lib/supabase/server';

/**
 * Every competition, or one. Anyone without competitions.manage gets "not found", so the
 * admin area does not announce itself.
 */
export async function loadAdminCompetitions(id?: number) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc(
    'admin_list_competitions',
    id === undefined ? {} : { p_id: id },
  );
  if (error?.code === '42501') notFound();
  return { competitions: (data ?? []) as AdminCompetition[], failed: Boolean(error) };
}

/** A competition's entries, best first, with what the review needs to see. */
export async function loadCompetitionStandings(id: number) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('admin_competition_standings', { p_id: id });
  if (error?.code === '42501') notFound();
  return { standings: (data ?? []) as CompetitionStanding[], failed: Boolean(error) };
}

/** What the admin sees the competition as: its stored status, and whether its window passed. */
export const adminCompetitionStatuses = [
  'draft',
  'published',
  'cancelled',
  'ended',
  'paid',
] as const;
export type AdminCompetitionStatus = (typeof adminCompetitionStatuses)[number];

export const isAdminCompetitionStatus = (value: unknown): value is AdminCompetitionStatus =>
  typeof value === 'string' && (adminCompetitionStatuses as readonly string[]).includes(value);
