-- Task 2.1: the owner's notice before a level or a rank goes down.
--
-- The owner approved seven days for both on 2026-12-23 (question 3 of the task 2.1 plan).
-- Until now both were empty, so nobody could move down. The admin can change either value
-- later from the settings screen; every change is versioned and audited there.

insert into public.setting_versions (setting_key, value, effective_at, reason, request_id)
values
  ('levels.downgrade_notice', '"P7D"', pg_catalog.now(),
    'Approved by the owner on 2026-12-23: seven days notice before a level goes down',
    '2a1c0000-0000-4000-8000-0000000b0001'),
  ('ranks.downgrade_notice', '"P7D"', pg_catalog.now(),
    'Approved by the owner on 2026-12-23: seven days notice before a rank goes down',
    '2a1c0000-0000-4000-8000-0000000b0002');
