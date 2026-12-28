import { notFound } from 'next/navigation';

import {
  listArgs,
  readActivity,
  readClosure,
  readDeviceReport,
  readMessages,
  readProfile,
  readStanding,
  readWithdrawalAddress,
  type ListFilters,
} from '@/lib/admin/subscribers';
import { supabaseServer } from '@/lib/supabase/server';
import type { Database } from '@/types/database';

export type AdminTrade = Database['public']['Functions']['admin_list_trades']['Returns'][number];
export type Instrument = Database['public']['Functions']['get_instruments']['Returns'][number];

/**
 * The trades an admin manages: all of them, or one. Anyone without the permission (or
 * without a two-factor session) gets "not found", so the admin area does not announce
 * itself.
 */
export async function loadAdminTrades(tradeId?: number) {
  const supabase = await supabaseServer();
  const [trades, instruments] = await Promise.all([
    supabase.rpc('admin_list_trades', tradeId === undefined ? {} : { p_trade_id: tradeId }),
    supabase.rpc('get_instruments'),
  ]);
  if (trades.error?.code === '42501') notFound();
  return {
    trades: trades.data ?? [],
    instruments: instruments.data ?? [],
    failed: Boolean(trades.error || instruments.error),
  };
}

/**
 * A closed trade's result: each participant's latest line, the corrections, and the proofs
 * with short-lived links (the bucket is private; only an admin can sign them).
 */
export async function loadTradeResult(tradeId: number) {
  const supabase = await supabaseServer();
  const [lines, corrections, proofs] = await Promise.all([
    supabase.rpc('admin_trade_result', { p_trade_id: tradeId }),
    supabase.rpc('admin_trade_corrections', { p_trade_id: tradeId }),
    supabase.rpc('admin_trade_proofs', { p_trade_id: tradeId }),
  ]);
  const paths = (proofs.data ?? []).map((proof) => proof.object_path);
  const signed = paths.length
    ? await supabase.storage.from('trade-proofs').createSignedUrls(paths, PROOF_LINK_SECONDS)
    : { data: [] };
  const urls = new Map((signed.data ?? []).map((item) => [item.path, item.signedUrl]));
  return {
    lines: lines.data ?? [],
    corrections: corrections.data ?? [],
    proofs: (proofs.data ?? []).map((proof) => ({
      ...proof,
      url: urls.get(proof.object_path) ?? null,
    })),
    failed: Boolean(lines.error || corrections.error || proofs.error),
  };
}

/** How long a proof link works: long enough to open it, short enough not to be shared. */
const PROOF_LINK_SECONDS = 600;

export type AdminWithdrawal =
  Database['public']['Functions']['admin_list_withdrawals']['Returns'][number];
export type AdminWithdrawalBatch =
  Database['public']['Functions']['admin_list_withdrawal_batches']['Returns'][number];
export type AdminAddressRequest =
  Database['public']['Functions']['admin_list_withdrawal_addresses']['Returns'][number];

/** The open withdrawals and the batches, for the withdrawals screen (task 1.8b). */
export async function loadAdminWithdrawals() {
  const supabase = await supabaseServer();
  const [withdrawals, batches] = await Promise.all([
    supabase.rpc('admin_list_withdrawals', {}),
    supabase.rpc('admin_list_withdrawal_batches'),
  ]);
  if (withdrawals.error?.code === '42501') notFound();
  return {
    withdrawals: withdrawals.data ?? [],
    batches: batches.data ?? [],
    failed: Boolean(withdrawals.error || batches.error),
  };
}

/** Address requests waiting for the admin's review. */
export async function loadAddressRequests() {
  const supabase = await supabaseServer();
  const requests = await supabase.rpc('admin_list_withdrawal_addresses');
  if (requests.error?.code === '42501') notFound();
  return { requests: requests.data ?? [], failed: Boolean(requests.error) };
}

/** What admin_withdrawal_controls returns: the database builds it as JSON. */
export type WithdrawalControls = {
  paused: boolean;
  senders: { address: string; label: string; created_at: string }[];
  blocked: { address: string; reason: string; created_at: string }[];
  users: {
    email: string;
    paused: boolean;
    address_locked: boolean;
    daily_amount_limit: string | null;
    daily_count_limit: number | null;
    reason: string;
    updated_at: string;
  }[];
};

export async function loadWithdrawalControls() {
  const supabase = await supabaseServer();
  const [controls, settings] = await Promise.all([
    supabase.rpc('admin_withdrawal_controls'),
    supabase.rpc('get_settings'),
  ]);
  if (controls.error?.code === '42501') notFound();
  const minimum = settings.data?.find((row) => row.key === 'deposits.min_amount');
  const pause = settings.data?.find((row) => row.key === 'withdrawals.paused');
  return {
    controls: (controls.data as WithdrawalControls | null) ?? null,
    /** set_settings refuses a change that does not name the version it replaces. */
    pauseVersion: pause?.version_id ?? null,
    /** Null for a role that may not read the settings. */
    minimumDeposit:
      typeof minimum?.value === 'string'
        ? { amount: minimum.value, version: minimum.version_id }
        : null,
    failed: Boolean(controls.error),
  };
}

export type AdminKycSubmission =
  Database['public']['Functions']['admin_list_kyc']['Returns'][number];

/** Identity submissions in one status, for the review screen (task 1.9). */
export async function loadAdminKyc(status: string) {
  const supabase = await supabaseServer();
  const list = await supabase.rpc('admin_list_kyc', { p_status: status });
  if (list.error?.code === '42501') notFound();
  return { submissions: list.data ?? [], failed: Boolean(list.error) };
}

export type AdminSubscriber =
  Database['public']['Functions']['admin_list_subscribers']['Returns'][number];

/** One page of the subscribers matching the filters, with how many match in all. */
export async function loadSubscribers(filters: ListFilters) {
  const supabase = await supabaseServer();
  const list = await supabase.rpc('admin_list_subscribers', {
    ...listArgs(filters),
    p_page: filters.page,
  });
  if (list.error?.code === '42501') notFound();
  const subscribers = list.data ?? [];
  return { subscribers, matches: subscribers[0]?.matches ?? 0, failed: Boolean(list.error) };
}

/** The messages the admin sent to everyone, newest first. */
export async function loadBroadcasts() {
  const supabase = await supabaseServer();
  const list = await supabase.rpc('admin_list_messages', {});
  return { messages: readMessages(list.data), failed: Boolean(list.error) };
}

/**
 * One subscriber's profile, as the database builds it. Opening it is recorded in the
 * audit log by the same call. Unknown accounts are "not found", like a missing permission.
 */
export async function loadSubscriber(userId: string) {
  const supabase = await supabaseServer();
  const [opened, devices, standing, address, activity, audit, messages, adjustments, closure] =
    await Promise.all([
      supabase.rpc('admin_open_subscriber', { p_user: userId }),
      supabase.rpc('admin_subscriber_devices', { p_user: userId }),
      supabase.rpc('admin_account_standing', { p_user: userId }),
      supabase.rpc('admin_withdrawal_address', { p_user: userId }),
      supabase.rpc('admin_subscriber_activity', { p_user: userId }),
      supabase.rpc('admin_subscriber_audit', { p_user: userId }),
      supabase.rpc('admin_list_messages', { p_user: userId }),
      supabase.rpc('admin_list_balance_adjustments', { p_user: userId }),
      supabase.rpc('admin_account_closure', { p_user: userId }),
    ]);
  if (opened.error?.code === '42501' || opened.error?.code === 'P0002') notFound();
  const profile = readProfile(opened.data);
  // The device section (task 1.9d) may fail on its own; the rest of the profile still shows.
  return {
    profile,
    devices: readDeviceReport(devices.data),
    standing: readStanding(standing.data),
    address: readWithdrawalAddress(address.data),
    addressFailed: Boolean(address.error),
    activity: readActivity(activity.data),
    // Without audit.read the trail is left out, not the profile.
    audit: audit.error ? null : (audit.data ?? []),
    messages: readMessages(messages.data),
    adjustments: adjustments.data ?? [],
    closure: readClosure(closure.data),
    failed: Boolean(opened.error) || !profile,
  };
}
