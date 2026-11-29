-- Deny by default.
--
-- Supabase grants the browser roles (anon, authenticated) full access to every new
-- object in "public" and relies on RLS alone. Here a new table, sequence or function
-- starts closed instead, so forgetting an RLS policy can never expose data. Each later
-- migration grants exactly what it needs.
--
-- Migrations run as "postgres", so these rules cover every object we create.

alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;

alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;

alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated;

-- PostgreSQL lets PUBLIC execute every new function. That default is global, so it
-- cannot be removed for one schema only.
alter default privileges for role postgres
  revoke execute on functions from public;
