import { notFound } from 'next/navigation';

import { supabaseServer } from '@/lib/supabase/server';

// The general admin screens (admin powers, part 7): the platform's switches, the held
// deposits and the whole audit log. Every read is checked again by the database.

export const PLATFORM_SWITCHES = {
  kill: 'risk.kill_switch',
  maintenance: 'platform.maintenance_mode',
  withdrawals: 'withdrawals.paused',
} as const;

export type SwitchName = keyof typeof PLATFORM_SWITCHES;

export type PlatformSwitch = {
  name: SwitchName;
  key: string;
  on: boolean;
  /** The version a change replaces; null for a value set for the first time. */
  version: number | null;
};

export async function loadPlatformSwitches() {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_settings');
  if (error?.code === '42501') notFound();
  const rows = new Map((data ?? []).map((row) => [row.key, row]));
  const switches: PlatformSwitch[] = (Object.keys(PLATFORM_SWITCHES) as SwitchName[]).map(
    (name) => {
      const row = rows.get(PLATFORM_SWITCHES[name]);
      return {
        name,
        key: PLATFORM_SWITCHES[name],
        on: row?.value === true,
        version: row?.version_id ?? null,
      };
    },
  );
  return { switches, failed: Boolean(error) };
}

export async function loadHeldDeposits() {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('admin_list_held_deposits');
  if (error?.code === '42501') notFound();
  return { deposits: data ?? [], failed: Boolean(error) };
}

export type HeldDeposit = Awaited<ReturnType<typeof loadHeldDeposits>>['deposits'][number];

/** One page of the audit log, newest first; `before` is the oldest id of the page before. */
export async function loadAudit(action: string, before: number | null) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('admin_list_audit', {
    p_action: action,
    ...(before !== null && { p_before: before }),
  });
  if (error?.code === '42501') notFound();
  return { rows: data ?? [], failed: Boolean(error) };
}
