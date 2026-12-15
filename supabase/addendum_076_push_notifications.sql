-- Addendum 076: push notifications on the phone (#253).
--
-- Until now a notification was only a row behind the bell. This sends the same
-- row to the person's phone as well. Nothing about WHO gets notified of WHAT
-- changes: the existing triggers and the nightly cron keep writing to
-- public.notifications, and this listens to that one table - so every type,
-- present and future, is covered without touching its writer.
--
-- How a push leaves the database:
--   1. a row lands in notifications;
--   2. notifications_queue_push puts it in push_queue IF that person has a
--      phone registered, with the earliest moment it may go out (quiet hours);
--   3. request_push_dispatch() pokes the app (pg_net -> POST
--      /api/push/dispatch), which claims the due rows, words them in the
--      phone's language and hands them to Apple;
--   4. a pg_cron job repeats step 3 every minute, for rows that were waiting
--      out the night or whose first attempt failed.
--
-- A push can NEVER cost us the thing it is about. Step 2 runs inside the
-- transaction that inserted the notification - which may be a ticket sale - so
-- the whole trigger body swallows its own errors.
--
-- CLASSIFICATION: all three tables are service-role-only. RLS is on with no
-- policies AND the table grants are revoked, because RLS is row-level and a
-- device token is something only our server should ever hold. The app registers
-- a phone through a server action, never from the browser client.
--
-- SAFE ON A LIVE DB - additive. Code ships first and degrades: without these
-- tables, turning notifications on in the app says it couldn't, and nothing
-- else notices.
--
-- BEFORE RUNNING: Supabase dashboard -> Database -> Extensions -> enable pg_net
-- (pg_cron is already on since addendum_071). Enabled from the dashboard, not
-- here, for the reason written in addendum_071 section 4.
--
-- AFTER RUNNING, once per project, tell the database where its app lives:
--   update public.push_settings
--      set dispatch_url = 'https://<this environment>/api/push/dispatch';
-- Until that is set nothing is sent, so staging can never poke prod.
--
-- Run order: STAGING first, then PROD. Every statement is re-runnable.
-- Verify:
--   select jobname, schedule, active from cron.job;          -- lists push-dispatch
--   select dispatch_url from public.push_settings;           -- this environment's URL
--   select status_code, created from net._http_response order by created desc limit 5;

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'pg_cron is not enabled. Supabase dashboard -> Integrations -> Cron -> Enable, then re-run this file (it is safe to re-run).';
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise exception 'pg_net is not enabled. Supabase dashboard -> Database -> Extensions -> pg_net -> Enable, then re-run this file (it is safe to re-run).';
  end if;
end
$$;

-- ============ 1. Tables ============

-- One row per installed app. The token is the key, not (user, token): a phone
-- belongs to whoever is signed in on it NOW, so registering again moves it.
create table if not exists public.push_devices (
  token text primary key check (token ~ '^[A-Za-z0-9:_-]+$' and char_length(token) between 32 and 512),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('ios', 'android')),
  -- The bundle id, which is also the APNs "topic": the real app and MGZ Staging
  -- are different apps to Apple.
  app_id text not null,
  -- Apple runs two push services. App Store and TestFlight builds use
  -- production; a build run straight from Xcode uses sandbox. The app can't
  -- tell which it is, so the sender finds out and remembers it here.
  environment text not null default 'production' check (environment in ('production', 'sandbox')),
  locale text not null default 'es' check (locale in ('en', 'es')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists push_devices_user_idx on public.push_devices (user_id);

create table if not exists public.push_queue (
  notification_id uuid primary key references public.notifications(id) on delete cascade,
  send_after timestamptz not null default now(),
  claimed_at timestamptz,
  attempts integer not null default 0
);
create index if not exists push_queue_due_idx on public.push_queue (send_after);

-- Exactly one row. The secret is generated here and read by both ends (the
-- database sends it, the app looks it up), so there is no password to copy
-- into Vercel and none to get wrong.
create table if not exists public.push_settings (
  id boolean primary key default true check (id),
  dispatch_url text check (dispatch_url like 'https://%'),
  dispatch_secret text not null
    default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into public.push_settings (id) values (true) on conflict (id) do nothing;

alter table public.push_devices enable row level security;
alter table public.push_queue enable row level security;
alter table public.push_settings enable row level security;

revoke all on public.push_devices, public.push_queue, public.push_settings from anon, authenticated;
grant all on public.push_devices, public.push_queue, public.push_settings to service_role;

-- ============ 2. Quiet hours ============

-- When a notification may reach the phone. Anything written between 22:00 and
-- 10:00 Madrid time waits until 10:00 - the "your gig is tomorrow" and "add
-- your photos" rows are written by a cron at 03:00 UTC, which would otherwise
-- wake a whole crowd at once. The exceptions are things another person just
-- did TO you and may be standing next to you waiting on.
create or replace function public.push_send_after(p_type text, p_now timestamptz default now())
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select case
    when p_type in ('ticket_offer', 'event_shared', 'friend_request', 'friend_accepted')
      then p_now
    when l.t::time < time '10:00'
      then (l.t::date + time '10:00') at time zone 'Europe/Madrid'
    when l.t::time >= time '22:00'
      then (l.t::date + 1 + time '10:00') at time zone 'Europe/Madrid'
    else p_now
  end
  from (select p_now at time zone 'Europe/Madrid' as t) l;
$$;

-- ============ 3. Poke the app ============

-- A row may be claimed if it is due, hasn't used up its three attempts, and
-- nobody is working on it. A claim older than two minutes is an attempt that
-- died or was told to try again.
create or replace function public.request_push_dispatch()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings public.push_settings;
begin
  select * into settings from public.push_settings limit 1;
  if settings.dispatch_url is null then
    return false;
  end if;

  if not exists (
    select 1 from public.push_queue q
    where q.send_after <= now()
      and q.attempts < 3
      and (q.claimed_at is null or q.claimed_at < now() - interval '2 minutes')
  ) then
    return false;
  end if;

  -- pg_net only queues the request here; it is sent after this transaction
  -- commits, so the app can always see the rows it is being told about.
  perform net.http_post(
    url := settings.dispatch_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || settings.dispatch_secret
    ),
    timeout_milliseconds := 10000
  );
  return true;
end;
$$;

-- ============ 4. Queue on insert ============

-- Per statement, not per row: announcing a show writes one notification per
-- follower in a single insert, and that should be one poke.
create or replace function public.queue_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    insert into public.push_queue (notification_id, send_after)
    select n.id, public.push_send_after(n.type)
    from fresh n
    where exists (select 1 from public.push_devices d where d.user_id = n.recipient_id)
    on conflict (notification_id) do nothing;

    if found then
      perform public.request_push_dispatch();
    end if;
  exception when others then
    -- See the header: the insert we are riding on may be somebody's ticket.
    raise warning 'queue_push failed: % (%)', sqlerrm, sqlstate;
  end;
  return null;
end;
$$;

drop trigger if exists notifications_queue_push on public.notifications;
create trigger notifications_queue_push
  after insert on public.notifications
  referencing new table as fresh
  for each statement execute function public.queue_push();

-- ============ 5. For the sender ============

-- Takes the next batch, so two dispatches running at once never send the same
-- notification twice. Also the housekeeping: a push more than 12 hours late is
-- noise, and three failed attempts is an answer.
create or replace function public.claim_push_queue(p_limit integer default 200)
returns setof uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.push_queue q
  where q.send_after < now() - interval '12 hours'
     or (q.attempts >= 3 and q.claimed_at < now() - interval '2 minutes');

  return query
  update public.push_queue q
     set claimed_at = now(), attempts = q.attempts + 1
   where q.notification_id in (
     select c.notification_id
       from public.push_queue c
      where c.send_after <= now()
        and c.attempts < 3
        and (c.claimed_at is null or c.claimed_at < now() - interval '2 minutes')
      order by c.send_after
      limit p_limit
      for update skip locked
   )
  returning q.notification_id;
end;
$$;

-- The number on the app icon: the same unread count the bell shows.
create or replace function public.push_unread_counts(p_users uuid[])
returns table (user_id uuid, unread bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select n.recipient_id, count(*)
  from public.notifications n
  where n.recipient_id = any (p_users) and n.read_at is null
  group by n.recipient_id;
$$;

revoke execute on function public.push_send_after(text, timestamptz) from public, anon, authenticated;
revoke execute on function public.request_push_dispatch() from public, anon, authenticated;
revoke execute on function public.queue_push() from public, anon, authenticated;
revoke execute on function public.claim_push_queue(integer) from public, anon, authenticated;
revoke execute on function public.push_unread_counts(uuid[]) from public, anon, authenticated;
grant execute on function public.push_send_after(text, timestamptz) to service_role;
grant execute on function public.request_push_dispatch() to service_role;
grant execute on function public.claim_push_queue(integer) to service_role;
grant execute on function public.push_unread_counts(uuid[]) to service_role;

-- ============ 6. The minute sweep ============

select cron.unschedule(jobid) from cron.job where jobname = 'push-dispatch';
select cron.schedule('push-dispatch', '* * * * *', $$select public.request_push_dispatch()$$);
