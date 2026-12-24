-- The chain watcher's start block, and the whole address pool in one answer.
--
-- Until now the first run started at the newest finalized block, so money sent before the
-- watcher was switched on was skipped. The owner now names the first block to read, once,
-- before the first run. After a block has been read the start block can no longer change:
-- the cursor never goes back and never skips.

alter table public.chain_scan_state
  -- The first block to read. The floor is the day before the first deposit address of the
  -- owner's seed existed (2026-12-23), so a number with a missing digit is refused; one with
  -- an extra digit stops the watcher with a clear error, and can still be corrected.
  add column start_block bigint check (start_block >= 141000000);

-- Run from the SQL editor, like import_deposit_addresses.
create function private.set_chain_start_block(p_block bigint, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  before public.chain_scan_state;
begin
  if coalesce(pg_catalog.char_length(pg_catalog.btrim(p_reason)), 0) < 3 then
    raise exception 'A reason is required' using errcode = 'invalid_parameter_value';
  end if;
  if p_block is null then
    raise exception 'A block number is required' using errcode = 'invalid_parameter_value';
  end if;
  select * into strict before from public.chain_scan_state where chain = 'bsc' for update;
  if before.last_block is not null then
    raise exception 'The watcher already started: it has read up to block %', before.last_block
      using errcode = 'PT409';
  end if;
  update public.chain_scan_state
  set start_block = p_block, updated_at = pg_catalog.now()
  where chain = 'bsc';
  perform private.audit(
    'chain_watcher.start_block', 'chain_scan_state', 'bsc',
    pg_catalog.jsonb_build_object('start_block', before.start_block),
    pg_catalog.jsonb_build_object('start_block', p_block),
    p_reason
  );
end;
$$;

-- The last block read; before the first run, the one before the start block.
create or replace function public.watcher_cursor()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(last_block, start_block - 1) from public.chain_scan_state where chain = 'bsc';
$$;

-- As before, and the first run continues from the start block when there is one. A run that
-- began before the owner set it cannot jump to the newest block any more.
create or replace function public.watcher_advance(p_from bigint, p_to bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_to < p_from - 1 then
    raise exception 'The cursor only moves forward' using errcode = 'invalid_parameter_value';
  end if;
  update public.chain_scan_state
  set last_block = p_to, updated_at = pg_catalog.now()
  where chain = 'bsc'
    and (
      coalesce(last_block, start_block - 1) = p_from - 1
      or (last_block is null and start_block is null and p_from = p_to + 1)
    );
  return found;
end;
$$;

-- One array instead of one row per address: the API cuts any list of rows at 1,000, and the
-- watcher would never see money sent to an address past that.
drop function public.watcher_addresses();
create function public.watcher_addresses()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(a.address order by a.derivation_index), '{}')
  from public.deposit_addresses a where a.provider = 'self';
$$;

revoke all on function private.set_chain_start_block(bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.watcher_addresses() from public, anon, authenticated, service_role;
grant execute on function public.watcher_addresses() to service_role;
