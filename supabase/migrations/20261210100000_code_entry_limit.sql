-- The wrong-code limit for joining trades (task 1.6). The owner asked Claude to choose it
-- (2026-12-04): five wrong codes per 15 minutes. A code is eight characters and is shown on
-- its card, so a wrong entry is a typo; five is room enough for a person and far too few to
-- guess one. Other trades settings (risk limits) are still the owner's to give.
insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('security.code_entry_attempts', '"5"', pg_catalog.now(),
    'Wrong trade codes allowed per window, chosen at the owner''s request (2026-12-04)',
    '3a0e5f0c-0000-4000-8000-000000000016'),
  ('security.code_entry_window', '"PT15M"', pg_catalog.now(),
    'Window for wrong trade codes, chosen at the owner''s request (2026-12-04)',
    '3a0e5f0c-0000-4000-8000-000000000017');
