import { notFound } from 'next/navigation';

import { supabaseServer } from '@/lib/supabase/server';

import {
  demoSettingKeys,
  type DemoSettingKey,
  type DemoSettings,
  type SiteText,
} from './demo-settings';

export type { DemoSettings, SiteText } from './demo-settings';

/**
 * The demo settings and the "if it were real" note. Anyone without settings.read gets
 * "not found", so the admin area does not announce itself.
 */
export async function loadDemoAdmin() {
  const supabase = await supabaseServer();
  const [settings, texts] = await Promise.all([
    supabase.rpc('get_settings'),
    supabase.rpc('admin_site_texts'),
  ]);
  if (settings.error?.code === '42501' || texts.error?.code === '42501') notFound();
  const values = Object.fromEntries(demoSettingKeys.map((key) => [key, null])) as DemoSettings;
  for (const row of settings.data ?? []) {
    if ((demoSettingKeys as readonly string[]).includes(row.key)) {
      values[row.key as DemoSettingKey] = typeof row.value === 'string' ? row.value : null;
    }
  }
  const note = (texts.data ?? []).find((row) => row.key === 'demo.summary_note') ?? null;
  return {
    settings: values,
    note: note as SiteText | null,
    failed: Boolean(settings.error || texts.error),
  };
}
