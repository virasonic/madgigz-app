-- Addendum 075: a fan photo's media_url must be the fan's own upload (#249).
--
-- THE HOLE. fan_photos.media_url (#195, addendum_060) was whatever the browser
-- sent. The insert policy checks who you are, that the row is pending and that
-- you attended - nothing about the URL - and attendance can be self-declared
-- (attended_events). So anyone could mark a past show "I was there" and store
-- an arbitrary external URL against it. That URL is then loaded in a plain
-- <img> by the organiser's browser on the review queue and, once approved, by
-- everyone on the show page and the artist profile: a tracking pixel aimed at
-- a named organiser, and an image the poster can swap after it was approved.
-- The anon key ships in the bundle, so the server action is not a control;
-- this has to be refused by the database.
--
-- THE RULE, enforced in the existing fan_photos_guard trigger on INSERT. A
-- signed-in user's media_url must be exactly
--
--   <origin>/storage/v1/object/public/event-media/fan-photos/<user_id>/<file>
--
-- and all three parts are checked:
--   1. <origin> is one of THIS project's own storage origins, listed in the new
--      public.storage_origins table. Matching the path alone is not enough:
--      anyone can serve that same path from a host of their own, and a
--      "*.supabase.co" pattern would accept a free project of the attacker's
--      with a bucket named event-media. The origin has to be pinned exactly,
--      and it differs between staging and prod, so it is data, not code.
--   2. the path is in the caller's own fan-photos/<user_id>/ folder, with a
--      plain file name (no query string, no fragment, no further slashes).
--   3. an object with that name really exists in the event-media bucket and
--      was uploaded by the caller (storage.objects.owner). The bucket's upload
--      policy lets any signed-in user write to any path, so the folder name
--      alone proves nothing about who put the file there.
--
-- Service-role and SQL-editor inserts (auth.uid() is null) skip the URL check:
-- they bypass RLS already, and the probe seeds rows that way.
--
-- CLASSIFICATION. public.storage_origins is service-role-only: RLS on, no
-- policies, every grant revoked. Nothing in it is secret (the origin is in the
-- browser bundle) but no client has a reason to read it and none may write it.
-- The trigger reads it as its owner (security definer).
--
-- SAFE TO RUN ON A LIVE DB, single phase. Nothing is revoked. Existing rows are
-- NOT re-checked - the rule applies to INSERT only (media_url was already
-- immutable on UPDATE) - so no row can fail it retroactively. Code ships first:
-- the server action applies the same rule from NEXT_PUBLIC_SUPABASE_URL, and
-- until this runs the database simply does not enforce it yet.
--
-- IT FAILS CLOSED. Until the origin row below exists, every fan photo insert is
-- refused with 'fan_photos_origin' (the app shows its generic "upload failed"
-- and logs the reason). So this addendum is TWO steps, in one sitting:
--
--   1. Run this file.
--   2. Run the ONE line for the database you are on. The value is that
--      environment's NEXT_PUBLIC_SUPABASE_URL: scheme and host only, no
--      trailing slash, no path.
--
--      STAGING:
--        insert into public.storage_origins (origin, note)
--        values ('https://hzuqhraoslgjibdcccyx.supabase.co', 'staging project URL')
--        on conflict do nothing;
--
--      PROD:
--        insert into public.storage_origins (origin, note)
--        values ('https://auth.aurasonic.es', 'prod custom domain (#122)')
--        on conflict do nothing;
--
--      A brand-new project built from staging_full_setup.sql needs its own URL
--      inserted the same way. If NEXT_PUBLIC_SUPABASE_URL ever changes (as it
--      did in #122), add the new origin BEFORE the deploy that switches to it,
--      and leave the old row in place.
--
-- Run order: STAGING first, then PROD. Every statement is re-runnable.
-- Verify:
--   * the last statement of this file lists the origins: one row after step 2.
--   * node scripts/probe-fan-photos.mjs .env.staging   (after step 2 on staging)
--   * audit what is ALREADY stored - rows this lists predate the rule and are
--     either from an older project URL or not our storage at all; look at each:
--       select p.id, p.status, p.user_id, p.media_url
--         from public.fan_photos p
--        where not exists (
--          select 1 from public.storage_origins s
--           where starts_with(
--             p.media_url,
--             s.origin || '/storage/v1/object/public/event-media/fan-photos/'
--               || p.user_id::text || '/'));

-- ============ 1. This project's own storage origins ============

create table if not exists public.storage_origins (
  -- Scheme + host exactly as the app's NEXT_PUBLIC_SUPABASE_URL has them. The
  -- check keeps out the two easy mistakes (a trailing slash, a pasted path),
  -- either of which would make the row match nothing.
  origin text primary key check (origin ~ '^https://[a-z0-9.-]+$'),
  note text,
  created_at timestamptz not null default now()
);

comment on table public.storage_origins is
  'Origins this project serves Storage from. A fan photo URL must start with one (addendum_075). Service-role only.';

alter table public.storage_origins enable row level security;
revoke all on public.storage_origins from public, anon, authenticated;

-- ============ 2. The guard trigger, with the media_url rule ============

-- Full replacement of the function from addendum_060 (the only addendum that
-- defines it). The cap and the "review only touches status" rule are unchanged;
-- the INSERT branch gains the URL check. The trigger itself already exists and
-- keeps pointing at this function.
create or replace function public.fan_photos_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_marker constant text := '/storage/v1/object/public/event-media/';
  v_cut integer;
  v_origin text;
  v_object text;
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.fan_photos p
        where p.user_id = new.user_id and p.event_id = new.event_id) >= 3 then
      raise exception 'fan_photos_limit' using errcode = 'check_violation';
    end if;

    -- Only for a signed-in user's request. Before-row triggers run ahead of the
    -- RLS check, so an anon insert passes through here untouched and is then
    -- refused by the policy (auth.uid() = user_id).
    if auth.uid() is not null then
      v_cut := position(v_marker in new.media_url);
      if v_cut = 0 then
        raise exception 'fan_photos_media_url' using errcode = 'check_violation';
      end if;
      -- Everything before the FIRST marker is the origin, compared whole, so
      -- "https://ours@evil.example" or a second marker further along cannot
      -- smuggle a different host past it.
      v_origin := left(new.media_url, v_cut - 1);
      v_object := substr(new.media_url, v_cut + length(v_marker));

      if v_object !~ ('^fan-photos/' || new.user_id::text || '/[A-Za-z0-9._-]+$') then
        raise exception 'fan_photos_media_url' using errcode = 'check_violation';
      end if;

      -- Also raised when the table is empty: no origin listed, nothing allowed.
      if not exists (select 1 from public.storage_origins s where s.origin = v_origin) then
        raise exception 'fan_photos_origin' using errcode = 'check_violation';
      end if;

      -- `owner` is what this project's storage policies already key on
      -- (addendum_004, 070); `owner_id` is its text successor. Either names
      -- the uploader.
      if not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'event-media'
          and o.name = v_object
          and (o.owner = new.user_id or o.owner_id = new.user_id::text)
      ) then
        raise exception 'fan_photos_media_url' using errcode = 'check_violation';
      end if;
    end if;

    return new;
  end if;

  if new.user_id <> old.user_id or new.event_id <> old.event_id or new.media_url <> old.media_url then
    raise exception 'fan_photos_immutable' using errcode = 'check_violation';
  end if;
  if new.status <> old.status then
    new.reviewed_at := now();
    new.reviewed_by := auth.uid();
  end if;
  return new;
end;
$$;

-- ============ 3. What is listed (empty = fan photo uploads are refused) ============

select origin, note, created_at from public.storage_origins order by created_at;
