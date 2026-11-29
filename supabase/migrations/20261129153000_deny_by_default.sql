-- Deny by default.
--
-- Depending on when a Supabase project was created, every new object in "public" is
-- either open to the API roles or closed. A money platform cannot depend on that, so
-- this states it explicitly and every environment behaves the same: a new table,
-- sequence or function starts closed, and forgetting an RLS policy exposes nothing.
--
-- service_role is included on purpose. It bypasses RLS, so a leaked secret key must
-- reach only what a later migration granted to it explicitly.
--
-- Migrations run as "postgres", so these rules cover every object we create.

alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated, service_role;

-- PostgreSQL lets PUBLIC execute every new function. That default is global, so it
-- cannot be removed for one schema only.
alter default privileges for role postgres
  revoke execute on functions from public;
