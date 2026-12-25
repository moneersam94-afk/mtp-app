-- The invitation page /r/{code} (task 1.13): who invites the visitor, by the chosen username
-- and picture only. The inviter shares the link themselves, which is why the name may show.
-- Nothing comes back for an unknown code, an account without a chosen username, or a
-- suspended account, so the page then looks like any other invitation. No referral is
-- bound here: public.settle_referral still does that once, at sign-up.

create function public.get_inviter(p_code text)
returns table (username text, avatar_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.username, p.avatar_path
  from public.profiles p
  where p.referral_code = pg_catalog.upper(pg_catalog.btrim(p_code))
    and p.username is not null
    and not private.is_suspended(p.id);
$$;

revoke all on function public.get_inviter(text) from public, anon, authenticated, service_role;
grant execute on function public.get_inviter(text) to anon, authenticated;
