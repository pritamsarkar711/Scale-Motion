-- scalmo_admin_grant is the only privileged write in the schema with no owner check.
--
-- Every other admin function opens with `if not public.scalmo_is_admin(prof.email)`
-- and its parameters are checked against the caller. This one takes an arbitrary
-- email and writes plan_code = 'LF' — Lifetime, the tier that is deliberately kept
-- out of the purchasable list in src/lib/plans.ts — with no check at all. Because it
-- is `security definer`, RLS on scalmo_profiles does not constrain it, and because
-- PostgreSQL grants EXECUTE to PUBLIC when a function is created and this schema has
-- no blanket revoke, any caller holding the published anon key could run it: for
-- themselves, or to hand Lifetime access to any address.
--
-- The app never calls it (src/lib/scalmo.ts uses the guarded scalmo_admin_assign_plan
-- for the same job), so the hole had no user-visible purpose. It is kept working for
-- manual owner use in the SQL editor, but only for the owner.
create or replace function public.scalmo_admin_grant(p_email text)
returns void language plpgsql security definer set search_path = public as $$
declare
  prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  update public.scalmo_profiles
    set plan_code = 'LF', plan_expires_at = null
    where lower(email) = lower(p_email);
  insert into public.scalmo_moderation_log (action, email, reason, actor)
    values ('plan_granted', lower(p_email), 'Lifetime', prof.email);
end $$;

-- Remove the implicit PUBLIC grant, then allow signed-in callers; scalmo_is_admin
-- inside the body is what decides whether the signed-in caller is the owner.
revoke execute on function public.scalmo_admin_grant(text) from public, anon;
grant execute on function public.scalmo_admin_grant(text) to authenticated;

-- The other scalmo_admin_* functions already refuse a caller without an owner JWT,
-- but they were reachable by anon through the same default grant. Taking that away
-- means a future admin function that forgets its guard is unreachable rather than
-- exposed. Nothing in the client calls these as anon, so this changes no behaviour.
do $$
declare fn text;
begin
  for fn in
    select p.oid::regprocedure::text
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'scalmo_admin\_%' escape '\'
  loop
    execute format('revoke execute on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;
