-- CI only. Recreates the open defaults of older Supabase projects, so that CI can prove
-- two things: the deny-by-default test really fails on an open database, and the
-- migration really closes one. Never run this on a shared database.

alter default privileges for role postgres in schema public
  grant all on tables to anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  grant all on sequences to anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  grant all on functions to anon, authenticated, service_role;

alter default privileges for role postgres
  grant execute on functions to public;
