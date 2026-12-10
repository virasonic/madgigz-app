-- Addendum 074: the morning-after "add your photos" nudge (Memories).
--
-- The day after a gig, everyone who was there gets ONE in-app notification
-- inviting them to add their photos to their Memories wall. There is no push:
-- it is a row in public.notifications, written by the nightly cron
-- (/api/cron/purge-accounts, service role) the same way "your gig is tomorrow"
-- is. Clients still cannot insert notifications - no policy or grant changes.
--
-- Two things, both on public.notifications:
--   * 'memory_nudge' joins the allowed types. The list below is the full one
--     from addendum_060 (the last addendum to touch it; 061-073 do not) plus
--     the new value. Copying an older list would silently outlaw the newer
--     types and break the triggers that write them.
--   * a partial unique index so a fan is nudged once per gig, however many
--     tickets they held and however many times the job runs. The job looks back
--     two days so one missed night is caught up; this index is what makes that
--     safe, and it backstops two runs racing each other.
--
-- SAFE TO RUN ON A LIVE DB, single phase, additive only: the constraint is
-- widened (every existing row still passes) and an index is added. Nothing is
-- revoked or dropped for good. Code ships first and degrades: until this runs
-- the insert is refused with 23514 and the job quietly nudges nobody.
--
-- Run order: STAGING first, then PROD. Every statement is re-runnable.
-- Verify:
--   select pg_get_constraintdef(oid) from pg_constraint
--    where conname = 'notifications_type_check';   -- lists 13 types
--   select indexdef from pg_indexes
--    where indexname = 'notifications_memory_nudge_once';

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (
  type in (
    'tagged_in_event',
    'new_follower',
    'followed_artist_show',
    'event_upcoming',
    'ticket_sold',
    'friend_request',
    'friend_accepted',
    'friend_going',
    'event_shared',
    'ticket_offer',
    'fan_photo_pending',
    'fan_photo_approved',
    'memory_nudge'
  )
);

create unique index if not exists notifications_memory_nudge_once
  on public.notifications (recipient_id, event_id)
  where type = 'memory_nudge';
