-- Settings: every configurable value of the platform, with its full history.
--
-- public.settings defines each value (type, unit, allowed range). The values themselves
-- live in public.setting_versions, which is append-only: a change is a new version with a
-- reason and an effective time, never an edit. That answers "which fee applied on that
-- day" in any dispute, and it is the rule the owner approved:
--
-- * A value takes effect now or later, never in the past.
-- * Raising a fee needs a notice period (fees.increase_notice). Until the lawyer sets it,
--   raising a fee is refused. Lowering a fee is immediate.
-- * A value that was never given has no version at all. Every feature that depends on it
--   stays closed (see public.feature_requirements). Deposits need every withdrawal value,
--   so money cannot come in before it can go out.
--
-- Numbers travel as JSON strings ("0.5", not 0.5) so that no client turns them into a
-- binary float. "unlimited" is a value of its own, never the same as "not set".

create table public.settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  category text not null check (category ~ '^[a-z][a-z_]*$'),
  value_type text not null
    check (value_type in ('decimal', 'integer', 'boolean', 'duration', 'country_list')),
  -- Only numbers have a unit and a range. Percent values are 0 to 100 ("15" is 15%).
  unit text check (unit in ('usdt', 'percent', 'count')),
  min_value numeric,
  max_value numeric,
  allows_unlimited boolean not null default false,
  -- Raising this value hurts users (a fee): it needs the notice period.
  increase_needs_notice boolean not null default false,
  description text not null,
  check ((value_type in ('decimal', 'integer')) = (unit is not null)),
  check (
    value_type in ('decimal', 'integer')
    or (min_value is null and max_value is null and not allows_unlimited and not increase_needs_notice)
  ),
  check (min_value is null or max_value is null or min_value <= max_value),
  check (unit <> 'percent' or (min_value >= 0 and max_value <= 100))
);

create table public.setting_versions (
  id bigint generated always as identity primary key,
  setting_key text not null references public.settings (key),
  value jsonb not null,
  effective_at timestamptz not null,
  reason text not null check (pg_catalog.char_length(pg_catalog.btrim(reason)) between 3 and 500),
  -- One request may change several settings; a repeated request changes nothing.
  request_id uuid not null,
  -- Filled in by the trigger.
  created_by uuid,
  created_at timestamptz not null,
  unique (setting_key, effective_at),
  unique (setting_key, request_id)
);

create index setting_versions_request_id on public.setting_versions (request_id);

-- Features that stay closed until every listed setting has a value.
create table public.feature_requirements (
  feature text not null check (feature ~ '^[a-z][a-z_]*$'),
  setting_key text not null references public.settings (key),
  primary key (feature, setting_key)
);

create index feature_requirements_setting_key on public.feature_requirements (setting_key);

-- Changing what a setting means, or which feature needs it, is an admin action too.
create trigger audit after insert or update or delete on public.settings
  for each row execute function private.audit_row_change('key');
create trigger audit after insert or update or delete on public.feature_requirements
  for each row execute function private.audit_row_change('feature', 'setting_key');

-- Reading ----------------------------------------------------------------------------

create function private.setting_definition(setting_key text)
returns public.settings
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  definition public.settings;
begin
  select * into definition from public.settings s where s.key = setting_key;
  if not found then
    raise exception 'Unknown setting: %', setting_key using errcode = 'invalid_parameter_value';
  end if;
  return definition;
end;
$$;

-- The value in force at a given time, or null when it was never given.
create function private.setting_value(setting_key text, as_of timestamptz default pg_catalog.now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.setting_definition(setting_key);
  return (
    select v.value
    from public.setting_versions v
    where v.setting_key = setting_value.setting_key and v.effective_at <= as_of
    order by v.effective_at desc
    limit 1
  );
end;
$$;

create function private.require_setting(setting_key text, as_of timestamptz default pg_catalog.now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  value jsonb := private.setting_value(setting_key, as_of);
begin
  if value is null then
    raise exception 'Setting % has no value yet', setting_key
      using errcode = 'PT503', hint = 'The owner must set it before this feature opens.';
  end if;
  return value;
end;
$$;

create function private.setting_is_unlimited(setting_key text, as_of timestamptz default pg_catalog.now())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.require_setting(setting_key, as_of) = '"unlimited"'::jsonb;
$$;

-- A number. Refuses "unlimited", which the caller must check first with
-- private.setting_is_unlimited(): a null that means "no limit" is too easy to misread.
create function private.setting_numeric(setting_key text, as_of timestamptz default pg_catalog.now())
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  value jsonb := private.require_setting(setting_key, as_of);
begin
  if (private.setting_definition(setting_key)).value_type not in ('decimal', 'integer') then
    raise exception 'Setting % is not a number', setting_key using errcode = 'wrong_object_type';
  end if;
  if value = '"unlimited"'::jsonb then
    raise exception 'Setting % is unlimited', setting_key
      using errcode = 'invalid_parameter_value',
        hint = 'Check private.setting_is_unlimited() first.';
  end if;
  return (value #>> '{}')::numeric;
end;
$$;

create function private.setting_boolean(setting_key text, as_of timestamptz default pg_catalog.now())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (private.setting_definition(setting_key)).value_type <> 'boolean' then
    raise exception 'Setting % is not a boolean', setting_key using errcode = 'wrong_object_type';
  end if;
  return (private.require_setting(setting_key, as_of))::boolean;
end;
$$;

create function private.setting_duration(setting_key text, as_of timestamptz default pg_catalog.now())
returns interval
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (private.setting_definition(setting_key)).value_type <> 'duration' then
    raise exception 'Setting % is not a duration', setting_key using errcode = 'wrong_object_type';
  end if;
  return (private.require_setting(setting_key, as_of) #>> '{}')::interval;
end;
$$;

-- The settings a feature still lacks. Empty means the feature may open.
create function private.missing_settings(feature text)
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.feature_requirements r where r.feature = missing_settings.feature) then
    raise exception 'Unknown feature: %', feature using errcode = 'invalid_parameter_value';
  end if;
  return query
    select r.setting_key
    from public.feature_requirements r
    where r.feature = missing_settings.feature
      and private.setting_value(r.setting_key) is null
    order by r.setting_key;
end;
$$;

create function private.require_feature(feature text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  missing text[] := array(select private.missing_settings(feature));
begin
  if pg_catalog.cardinality(missing) > 0 then
    raise exception 'This feature is not available yet'
      using errcode = 'PT503',
        detail = 'Missing settings: ' || pg_catalog.array_to_string(missing, ', ');
  end if;
end;
$$;

-- Writing ----------------------------------------------------------------------------

-- Checks a value against its definition and returns it as a number (null for values that
-- are not numbers, and for "unlimited").
create function private.check_setting_value(definition public.settings, value jsonb)
returns numeric
language plpgsql
stable
set search_path = ''
as $$
declare
  text_value text;
  number numeric;
begin
  if definition.value_type in ('decimal', 'integer') then
    if value = '"unlimited"'::jsonb then
      if not definition.allows_unlimited then
        raise exception '% cannot be unlimited', definition.key using errcode = 'invalid_parameter_value';
      end if;
      return null;
    end if;
    text_value := case when pg_catalog.jsonb_typeof(value) = 'string' then value #>> '{}' end;
    if definition.value_type = 'integer' and text_value !~ '^(0|[1-9][0-9]*)$'
      or definition.value_type = 'decimal' and text_value !~ '^-?(0|[1-9][0-9]*)(\.[0-9]{1,6})?$'
      or text_value is null
    then
      raise exception '% needs a % written as a string, like "10" or "0.5"',
        definition.key, definition.value_type
        using errcode = 'invalid_parameter_value';
    end if;
    number := text_value::numeric;
    if number < definition.min_value or number > definition.max_value then
      raise exception '% must be between % and %',
        definition.key, definition.min_value, definition.max_value
        using errcode = 'invalid_parameter_value';
    end if;
    return number;
  elsif definition.value_type = 'boolean' then
    if pg_catalog.jsonb_typeof(value) <> 'boolean' then
      raise exception '% needs true or false', definition.key using errcode = 'invalid_parameter_value';
    end if;
  elsif definition.value_type = 'duration' then
    text_value := case when pg_catalog.jsonb_typeof(value) = 'string' then value #>> '{}' end;
    -- ISO 8601, for example P7D, P1M or PT5M.
    if text_value is null
      or text_value !~ '^P(?!$)([0-9]+Y)?([0-9]+M)?([0-9]+W)?([0-9]+D)?(T(?=[0-9])([0-9]+H)?([0-9]+M)?([0-9]+S)?)?$'
    then
      raise exception '% needs an ISO 8601 duration, like "P7D"', definition.key
        using errcode = 'invalid_parameter_value';
    end if;
    -- Postgres must be able to read it too.
    perform text_value::interval;
  elsif definition.value_type = 'country_list' then
    if pg_catalog.jsonb_typeof(value) <> 'array'
      or exists (
        select 1 from pg_catalog.jsonb_array_elements(value) as item
        where pg_catalog.jsonb_typeof(item) <> 'string' or item #>> '{}' !~ '^[A-Z]{2}$'
      )
      or (select count(*) from pg_catalog.jsonb_array_elements_text(value))
        <> (select count(distinct item) from pg_catalog.jsonb_array_elements_text(value) as item)
    then
      raise exception '% needs a list of distinct two-letter country codes, like ["XX"]',
        definition.key
        using errcode = 'invalid_parameter_value';
    end if;
  end if;
  return null;
end;
$$;

create function private.setting_versions_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  definition public.settings;
  new_number numeric;
  previous jsonb;
  notice interval;
begin
  -- One change per setting at a time.
  select * into definition from public.settings where key = new.setting_key for update;

  new.created_by := auth.uid();
  new.created_at := pg_catalog.now();

  if new.effective_at < pg_catalog.now() then
    raise exception 'A setting cannot take effect in the past' using errcode = 'invalid_parameter_value';
  end if;

  -- History stays a straight line: no version may be slipped in before a later one.
  if exists (
    select 1 from public.setting_versions
    where setting_key = new.setting_key and effective_at >= new.effective_at
  ) then
    raise exception '% already has a version taking effect at or after %',
      new.setting_key, new.effective_at
      using errcode = 'PT409';
  end if;

  new_number := private.check_setting_value(definition, new.value);

  if definition.increase_needs_notice then
    previous := private.setting_value(new.setting_key, new.effective_at);
    if previous is not null and previous <> '"unlimited"'::jsonb
      and new_number > (previous #>> '{}')::numeric
    then
      notice := (private.setting_value('fees.increase_notice') #>> '{}')::interval;
      if notice is null then
        raise exception 'Raising % needs a notice period, and none is set yet', new.setting_key
          using errcode = 'PT409', hint = 'Set fees.increase_notice first.';
      end if;
      if new.effective_at < pg_catalog.now() + notice then
        raise exception 'Raising % needs % of notice', new.setting_key, notice
          using errcode = 'PT409';
      end if;
    end if;
  end if;

  return new;
end;
$$;

create function private.setting_versions_is_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'setting_versions is append-only'
    using errcode = 'insufficient_privilege',
      hint = 'Add a new version instead.';
end;
$$;

create function private.setting_versions_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.audit(
    'setting.change',
    'setting',
    new.setting_key,
    pg_catalog.jsonb_build_object(
      'value',
      (
        select v.value from public.setting_versions v
        where v.setting_key = new.setting_key and v.effective_at < new.effective_at
        order by v.effective_at desc
        limit 1
      )
    ),
    pg_catalog.jsonb_build_object(
      'value', new.value, 'effective_at', new.effective_at, 'version_id', new.id
    ),
    new.reason
  );
  return null;
end;
$$;

-- Rules between settings, checked at the time a change takes effect. Returns a sentence
-- per broken rule.
create function private.settings_problems(as_of timestamptz)
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  levels text[] := array['bronze', 'silver', 'gold', 'platinum', 'diamond'];
  ranks text[] := array['member', 'ambassador', 'gold_ambassador', 'partner'];
  i integer;
  lower_value numeric;
  upper_value numeric;
  measure text;
begin
  -- Each level starts above the one before it. A level has a lower bound only, so every
  -- capital belongs to exactly one level.
  for i in 2 .. pg_catalog.array_length(levels, 1) loop
    lower_value := (private.setting_value('levels.' || levels[i - 1] || '.min_capital', as_of) #>> '{}')::numeric;
    upper_value := (private.setting_value('levels.' || levels[i] || '.min_capital', as_of) #>> '{}')::numeric;
    if lower_value >= upper_value then
      return next pg_catalog.format('Level %s must start above level %s', levels[i], levels[i - 1]);
    end if;
  end loop;

  -- A higher rank never asks for fewer active members.
  foreach measure in array array['direct_active', 'gen2_active'] loop
    for i in 2 .. pg_catalog.array_length(ranks, 1) loop
      lower_value := (private.setting_value('ranks.' || ranks[i - 1] || '.' || measure, as_of) #>> '{}')::numeric;
      upper_value := (private.setting_value('ranks.' || ranks[i] || '.' || measure, as_of) #>> '{}')::numeric;
      if lower_value > upper_value then
        return next pg_catalog.format('Rank %s must not need fewer %s than rank %s', ranks[i], measure, ranks[i - 1]);
      end if;
    end loop;
  end loop;

  -- Referral shares come out of the platform's fee and must leave part of it.
  for i in 1 .. pg_catalog.array_length(ranks, 1) loop
    lower_value := (private.setting_value('ranks.' || ranks[i] || '.gen1_share', as_of) #>> '{}')::numeric;
    upper_value := (private.setting_value('ranks.' || ranks[i] || '.gen2_share', as_of) #>> '{}')::numeric;
    if lower_value + upper_value >= 100 then
      return next pg_catalog.format('The two referral shares of rank %s must stay under 100%%', ranks[i]);
    end if;
  end loop;
end;
$$;

-- Runs at commit, so several related values can change together in one transaction.
create function private.setting_versions_consistency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  problems text[] := array(select private.settings_problems(new.effective_at));
begin
  if pg_catalog.cardinality(problems) > 0 then
    raise exception 'These settings do not fit together'
      using errcode = 'check_violation', detail = pg_catalog.array_to_string(problems, '; ');
  end if;
  return null;
end;
$$;

create trigger check_value before insert on public.setting_versions
  for each row execute function private.setting_versions_check();

create trigger append_only before update or delete on public.setting_versions
  for each row execute function private.setting_versions_is_append_only();

create trigger append_only_truncate before truncate on public.setting_versions
  for each statement execute function private.setting_versions_is_append_only();

create trigger audit after insert on public.setting_versions
  for each row execute function private.setting_versions_audit();

create constraint trigger consistency after insert on public.setting_versions
  deferrable initially deferred
  for each row execute function private.setting_versions_consistency();

-- API --------------------------------------------------------------------------------

-- Every setting with the value in force and the next scheduled change, if any. Numbers
-- are strings. Needs settings.read.
create function public.get_settings()
returns table (
  key text,
  category text,
  value_type text,
  unit text,
  min_value text,
  max_value text,
  allows_unlimited boolean,
  increase_needs_notice boolean,
  value jsonb,
  version_id bigint,
  effective_at timestamptz,
  next_value jsonb,
  next_effective_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('settings.read');
  return query
    select
      s.key,
      s.category,
      s.value_type,
      s.unit,
      s.min_value::text,
      s.max_value::text,
      s.allows_unlimited,
      s.increase_needs_notice,
      current_version.value,
      current_version.id,
      current_version.effective_at,
      next_version.value,
      next_version.effective_at
    from public.settings s
    left join lateral (
      select v.id, v.value, v.effective_at from public.setting_versions v
      where v.setting_key = s.key and v.effective_at <= pg_catalog.now()
      order by v.effective_at desc
      limit 1
    ) as current_version on true
    left join lateral (
      select v.value, v.effective_at from public.setting_versions v
      where v.setting_key = s.key and v.effective_at > pg_catalog.now()
      order by v.effective_at
      limit 1
    ) as next_version on true
    order by s.key;
end;
$$;

-- Changes one or more settings together. Needs settings.write and a fresh two-factor code.
--
-- p_changes: [{"key": "withdrawals.fee", "value": "3.5", "expected_version": 12}, ...]
--   expected_version is the latest version id the admin saw (null when the setting had no
--   value). If someone changed it since, nothing is saved.
-- p_effective_at: when the new values take effect; now when omitted.
-- p_request_id: a new id per change. Sending the same request again returns the first
--   result and changes nothing.
create function public.set_settings(
  p_changes jsonb,
  p_reason text,
  p_request_id uuid,
  p_effective_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  change jsonb;
  change_key text;
  latest_id bigint;
  version_ids bigint[] := '{}';
  inserted_id bigint;
  requested jsonb;
  applied jsonb;
begin
  perform private.require_permission('settings.write', true);

  if p_request_id is null then
    raise exception 'A request id is required' using errcode = 'invalid_parameter_value';
  end if;
  if pg_catalog.jsonb_typeof(p_changes) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_changes) = 0
  then
    raise exception 'Changes must be a non-empty list' using errcode = 'invalid_parameter_value';
  end if;
  if (select count(distinct item ->> 'key') from pg_catalog.jsonb_array_elements(p_changes) item)
    <> pg_catalog.jsonb_array_length(p_changes)
  then
    raise exception 'Each setting may appear once' using errcode = 'invalid_parameter_value';
  end if;

  -- The same request again: answer as the first time, or refuse if it now asks for
  -- something else.
  if exists (select 1 from public.setting_versions v where v.request_id = p_request_id) then
    select pg_catalog.jsonb_object_agg(item ->> 'key', item -> 'value')
    into requested
    from pg_catalog.jsonb_array_elements(p_changes) item;
    select pg_catalog.jsonb_object_agg(v.setting_key, v.value), pg_catalog.array_agg(v.id order by v.id)
    into applied, version_ids
    from public.setting_versions v
    where v.request_id = p_request_id;
    if requested is distinct from applied then
      raise exception 'This request id was already used for a different change'
        using errcode = 'PT409';
    end if;
    return pg_catalog.jsonb_build_object('status', 'already_applied', 'version_ids', pg_catalog.to_jsonb(version_ids));
  end if;

  for change in select item from pg_catalog.jsonb_array_elements(p_changes) as item order by item ->> 'key' loop
    change_key := change ->> 'key';
    perform private.setting_definition(change_key);
    -- Lock first, then compare, so nobody changes it in between.
    perform 1 from public.settings where key = change_key for update;
    select v.id into latest_id
    from public.setting_versions v
    where v.setting_key = change_key
    order by v.effective_at desc
    limit 1;
    if latest_id is distinct from (change ->> 'expected_version')::bigint then
      raise exception '% was changed by someone else; reload and try again', change_key
        using errcode = 'PT409';
    end if;

    insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
    values (change_key, change -> 'value', coalesce(p_effective_at, pg_catalog.now()), p_reason, p_request_id)
    returning id into inserted_id;
    version_ids := version_ids || inserted_id;
  end loop;

  -- Check the rules between settings now, so the caller gets a clear error, then leave
  -- the rest of the transaction as it was.
  set constraints public.consistency immediate;
  set constraints public.consistency deferred;

  return pg_catalog.jsonb_build_object('status', 'applied', 'version_ids', pg_catalog.to_jsonb(version_ids));
end;
$$;

revoke all on function private.setting_definition(text) from public, anon, authenticated, service_role;
revoke all on function private.setting_value(text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.require_setting(text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.setting_is_unlimited(text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.setting_numeric(text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.setting_boolean(text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.setting_duration(text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.missing_settings(text) from public, anon, authenticated, service_role;
revoke all on function private.require_feature(text) from public, anon, authenticated, service_role;
revoke all on function private.check_setting_value(public.settings, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.setting_versions_check() from public, anon, authenticated, service_role;
revoke all on function private.setting_versions_is_append_only() from public, anon, authenticated, service_role;
revoke all on function private.setting_versions_audit() from public, anon, authenticated, service_role;
revoke all on function private.settings_problems(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.setting_versions_consistency() from public, anon, authenticated, service_role;
revoke all on function public.get_settings() from public, anon, authenticated, service_role;
revoke all on function public.set_settings(jsonb, text, uuid, timestamptz) from public, anon, authenticated, service_role;

-- Only these two functions are reachable through the API, and only by signed-in users.
-- They check the permission themselves; service_role is left out on purpose, so a leaked
-- secret key cannot change settings.
grant execute on function public.get_settings() to authenticated;
grant execute on function public.set_settings(jsonb, text, uuid, timestamptz) to authenticated;
