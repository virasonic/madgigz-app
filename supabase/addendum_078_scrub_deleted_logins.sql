-- Addendum 078: deleting an account must let go of its email address (#264)
--
-- Found 17 Dec 2026. When an account's 30 days are up, purgeAccount() swaps the
-- login's email for a placeholder and empties its details. Two things survived:
--
--   1. The details. "Set metadata to {}" is a merge in Supabase, so it removed
--      nothing: the old email, name and date of birth stayed on the login.
--   2. The Google/Apple link (auth.identities), with the old email on it.
--
-- So deleted people's data was still there, and their address was taken for
-- good: signing up again answered "this email already has an account, we've
-- emailed you a link", and no email ever came, because no live account had it.
--
-- The admin API cannot delete a login's identities, hence this function. It
-- refuses any account that is not already purged, so a wrong id does nothing.
-- Service-role only. Run on staging, then prod. Re-runnable. Until it runs, the
-- app empties the details itself and only the Google/Apple link is left behind.

create or replace function public.scrub_deleted_login(p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := 'deleted-' || p_user::text || '@deleted.madgigz.invalid';
begin
  -- Both marks of a finished purge, or hands off.
  if not exists (
    select 1
    from auth.users u
    join public.profiles p on p.id = u.id
    where u.id = p_user and u.email = v_email and p.deleted_at is not null
  ) then
    return false;
  end if;

  delete from auth.identities where user_id = p_user and provider <> 'email';

  update auth.identities
  set identity_data = jsonb_build_object('sub', p_user::text, 'email', v_email)
  where user_id = p_user;

  update auth.users
  set raw_user_meta_data = '{}'::jsonb,
      raw_app_meta_data = '{"provider":"email","providers":["email"]}'::jsonb
  where id = p_user;

  return true;
end;
$$;

revoke execute on function public.scrub_deleted_login(uuid) from public, anon, authenticated;
grant execute on function public.scrub_deleted_login(uuid) to service_role;

-- The accounts already deleted before this existed.
select count(*) filter (where public.scrub_deleted_login(p.id)) as cleaned
from public.profiles p
where p.deleted_at is not null;

notify pgrst, 'reload schema';

-- Should be 0.
select count(*) as still_holding_an_old_email
from public.profiles p
join auth.users u on u.id = p.id
where p.deleted_at is not null
  and (
    u.raw_user_meta_data <> '{}'::jsonb
    or exists (select 1 from auth.identities i where i.user_id = u.id and i.provider <> 'email')
  );
