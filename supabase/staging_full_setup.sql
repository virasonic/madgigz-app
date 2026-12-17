-- =====================================================================
-- MadGigz — full database setup for a FRESH Supabase project (staging)
-- GENERATED FILE. Do not hand-edit.
-- Rebuild: cat schema.sql + addendum_*.sql (numeric order) into this file.
-- Source of truth stays the individual files in supabase/.
-- Paste this whole file into the staging Supabase SQL Editor and Run.
-- =====================================================================

-- ############# schema.sql #############

-- MadGigz Stage 5 schema: run this once in the Supabase SQL Editor
-- (Project -> SQL Editor -> New query -> paste this whole file -> Run)

create extension if not exists "pgcrypto";

create type user_role as enum ('fan', 'artist', 'admin');
create type ticketing_mode as enum ('internal', 'external');
create type media_type as enum ('image', 'video');
create type discount_type as enum ('percent', 'fixed');

-- ============ TABLES ============

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  role user_role not null default 'fan',
  date_of_birth date,
  artist_name text,
  instagram text,
  tiktok text,
  twitter text,
  spotify text,
  youtube text,
  created_at timestamptz not null default now()
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  artist_id uuid references public.profiles(id) on delete set null,
  title text not null,
  artist_name text not null,
  venue text not null,
  city text not null default 'Madrid',
  event_date date not null,
  event_time text not null,
  price numeric(10,2) not null default 0,
  currency text not null default 'EUR',
  accent_color text not null default '#d76616',
  category text not null default 'Live Music',
  image_url text,
  capacity integer not null default 100,
  sold integer not null default 0,
  description text not null default '',
  lineup text[] not null default '{}',
  doors text,
  age_restriction text not null default 'All ages',
  rating numeric(2,1) not null default 0,
  ticketing_mode ticketing_mode not null default 'internal',
  ticketing_url text,
  created_at timestamptz not null default now()
);

create table public.content_posts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  artist_id uuid references public.profiles(id) on delete set null,
  artist_name text not null,
  show_title text not null,
  caption text not null default '',
  media_url text not null,
  media_type media_type not null default 'image',
  created_at timestamptz not null default now()
);

create table public.discounts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  type discount_type not null,
  value numeric(10,2) not null,
  event_id uuid references public.events(id) on delete cascade,
  max_uses integer,
  used_count integer not null default 0,
  expires_at timestamptz,
  active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  quantity integer not null default 1,
  price_paid numeric(10,2) not null default 0,
  discount_id uuid references public.discounts(id) on delete set null,
  purchased_at timestamptz not null default now(),
  checked_in_at timestamptz
);

create table public.saved_events (
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

-- ============ AUTO-CREATE PROFILE ON SIGNUP ============

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, username, role, date_of_birth)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)),
    coalesce((new.raw_user_meta_data->>'role')::user_role, 'fan'),
    nullif(new.raw_user_meta_data->>'date_of_birth', '')::date
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============ KEEP events.sold IN SYNC WITH REAL TICKET PURCHASES ============
-- A live aggregate (e.g. a view summing tickets per event) would need to read
-- other users' ticket rows, which RLS blocks for a browsing fan - so "sold" is
-- a denormalized counter kept correct by this trigger instead.

create or replace function public.handle_new_ticket()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  update public.events set sold = sold + new.quantity where id = new.event_id;
  return new;
end;
$$;

create trigger on_ticket_created
  after insert on public.tickets
  for each row execute function public.handle_new_ticket();

-- ============ ROW LEVEL SECURITY ============

alter table public.profiles enable row level security;
alter table public.events enable row level security;
alter table public.content_posts enable row level security;
alter table public.tickets enable row level security;
alter table public.saved_events enable row level security;
alter table public.discounts enable row level security;

create policy "Profiles are viewable by everyone" on public.profiles
  for select using (true);
create policy "Users can update own profile" on public.profiles
  for update using (auth.uid() = id);

create policy "Events are viewable by everyone" on public.events
  for select using (true);
create policy "Artists can insert their own events" on public.events
  for insert with check (auth.uid() = artist_id);
create policy "Artists can update their own events" on public.events
  for update using (auth.uid() = artist_id);
create policy "Artists can delete their own events" on public.events
  for delete using (auth.uid() = artist_id);

create policy "Content is viewable by everyone" on public.content_posts
  for select using (true);
create policy "Artists can insert their own content" on public.content_posts
  for insert with check (auth.uid() = artist_id);
create policy "Artists can delete their own content" on public.content_posts
  for delete using (auth.uid() = artist_id);

create policy "Users can view their own tickets" on public.tickets
  for select using (auth.uid() = user_id);
create policy "Artists can view tickets for their own events" on public.tickets
  for select using (
    exists (select 1 from public.events
            where events.id = tickets.event_id and events.artist_id = auth.uid())
  );
create policy "Users can buy their own tickets" on public.tickets
  for insert with check (auth.uid() = user_id);
create policy "Artists can check in tickets for their own events" on public.tickets
  for update using (
    exists (select 1 from public.events
            where events.id = tickets.event_id and events.artist_id = auth.uid())
  );

create policy "Users can view their own saved events" on public.saved_events
  for select using (auth.uid() = user_id);
create policy "Users can save events" on public.saved_events
  for insert with check (auth.uid() = user_id);
create policy "Users can unsave events" on public.saved_events
  for delete using (auth.uid() = user_id);

create policy "Active discounts are viewable by everyone" on public.discounts
  for select using (active = true);

-- ============ STORAGE ============

insert into storage.buckets (id, name, public)
values ('event-media', 'event-media', true)
on conflict (id) do nothing;

create policy "Event media is publicly accessible" on storage.objects
  for select using (bucket_id = 'event-media');
create policy "Authenticated users can upload event media" on storage.objects
  for insert with check (bucket_id = 'event-media' and auth.role() = 'authenticated');

-- ============ SEED: the original 8 Madrid mock events ============
-- artist_id is null (no owning artist account) so these are permanent, fan-buyable
-- events regardless of which artist accounts get created later.

insert into public.events
  (title, artist_name, venue, city, event_date, event_time, price, accent_color, category,
   image_url, capacity, description, lineup, doors, age_restriction, rating)
values
  ('Noche de Fuego', 'Los Cardenales', 'Sala But', 'Madrid', '2026-08-14', '22:00', 18, '#d76616', 'Rock',
   'https://picsum.photos/seed/noche-de-fuego/800/1200', 400,
   'Los Cardenales bring their high-energy blend of flamenco rock back to Sala But for one night only, celebrating the release of their new EP.',
   array['Los Cardenales', 'Turia', 'DJ Espectro'], '21:00', '18+', 4.8),

  ('Riviera Electrónica', 'Nuria Vox', 'La Riviera', 'Madrid', '2026-08-16', '23:00', 25, '#54c3bd', 'Electronic',
   'https://picsum.photos/seed/riviera-electronica/800/1200', 2000,
   'Nuria Vox headlines a night of deep house and techno on La Riviera''s riverside terrace, with support from Madrid''s up-and-coming DJ collective.',
   array['Nuria Vox', 'Colectivo Sur', 'Mateo Rein'], '22:00', '18+', 4.6),

  ('Indie Nights', 'Las Ventanas', 'Sala El Sol', 'Madrid', '2026-08-12', '21:30', 12, '#0d5c6d', 'Indie',
   'https://picsum.photos/seed/indie-nights-elsol/800/1200', 200,
   'A cozy night of dreamy guitars and analog synths in one of Madrid''s oldest independent venues. Las Ventanas play their first Madrid show of the year.',
   array['Las Ventanas', 'Julieta Marfil'], '21:00', '16+', 4.4),

  ('Arena Rock Fest', 'Hierro Norte', 'WiZink Center', 'Madrid', '2026-08-22', '20:30', 45, '#73241d', 'Rock',
   'https://picsum.photos/seed/wizink-arena-rock/800/1200', 8000,
   'Hierro Norte''s biggest headline show yet, with a full pyrotechnic stage production and support from three of Spain''s heaviest touring acts.',
   array['Hierro Norte', 'Cenizas', 'Lobo Rojo', 'Muralla'], '19:30', 'All ages', 4.9),

  ('Jazz de Madrugada', 'Trio Copérnico', 'Copérnico', 'Madrid', '2026-08-11', '22:30', 15, '#d76616', 'Jazz',
   'https://picsum.photos/seed/copernico-jazz/800/1200', 120,
   'Late-night jazz in an intimate basement setting. Trio Copérnico plays original compositions alongside reworked Spanish standards.',
   array['Trio Copérnico'], '22:00', '18+', 4.7),

  ('Caracol Cypher', 'MC Deriva', 'Sala Caracol', 'Madrid', '2026-08-19', '22:00', 14, '#54c3bd', 'Hip-Hop',
   'https://picsum.photos/seed/caracol-hiphop/800/1200', 350,
   'Madrid''s underground hip-hop scene takes over Sala Caracol for a night of live cyphers, scratch sets, and guest verses.',
   array['MC Deriva', 'Bloque 7', 'DJ Rasca'], '21:30', '18+', 4.5),

  ('Pop en la Nazca', 'Aire Nuevo', 'Nazca Club', 'Madrid', '2026-08-25', '21:00', 20, '#0d5c6d', 'Pop',
   'https://picsum.photos/seed/nazca-pop/800/1200', 600,
   'Aire Nuevo''s synth-pop tour hits Nazca Club with a full light show and their biggest Madrid crowd yet.',
   array['Aire Nuevo', 'Marina Cielo'], '20:30', '16+', 4.6),

  ('Acústico en El Sol', 'Pablo Aguas', 'Sala El Sol', 'Madrid', '2026-08-09', '20:00', 10, '#73241d', 'Singer-Songwriter',
   'https://picsum.photos/seed/sol-acoustic/800/1200', 200,
   'A stripped-back acoustic set from Pablo Aguas, just voice and guitar, ahead of his full-band tour next month.',
   array['Pablo Aguas'], '19:30', 'All ages', 4.3);


-- ############# addendum_001_sold_counter.sql #############

-- Addendum: adds a sold counter to events, kept in sync via trigger.
-- Run this once in the Supabase SQL Editor.

alter table public.events add column if not exists sold integer not null default 0;

create or replace function public.handle_new_ticket()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  update public.events set sold = sold + new.quantity where id = new.event_id;
  return new;
end;
$$;

drop trigger if exists on_ticket_created on public.tickets;
create trigger on_ticket_created
  after insert on public.tickets
  for each row execute function public.handle_new_ticket();


-- ############# addendum_002_discount_usage.sql #############

-- Addendum: RPC function that safely increments a discount code's used_count.
-- Callable by any authenticated user (narrow, single-purpose) since a fan
-- applying a code at checkout needs to bump usage as a side effect of their
-- own purchase, but shouldn't otherwise be able to write to discounts.
-- Run this once in the Supabase SQL Editor.

create or replace function public.increment_discount_usage(discount_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  update public.discounts set used_count = used_count + 1 where id = discount_id;
end;
$$;

grant execute on function public.increment_discount_usage(uuid) to authenticated;


-- ############# addendum_003_event_active.sql #############

-- Addendum: adds an "active" flag to events for admin moderation (hide, not
-- hard-delete, since real tickets/content can already reference an event).
-- Run this once in the Supabase SQL Editor.

alter table public.events add column if not exists active boolean not null default true;


-- ############# addendum_004_storage_delete_policy.sql #############

-- Addendum: allow uploaders to delete their own event-media Storage objects.
-- Only SELECT and INSERT policies existed on storage.objects, so an artist
-- removing a show's poster/content files silently did nothing (remove()
-- doesn't error - RLS just filters the delete down to zero matching rows).
-- Run this once in the Supabase SQL Editor.

create policy "Owners can delete their own event media" on storage.objects
  for delete using (bucket_id = 'event-media' and auth.uid() = owner);


-- ############# addendum_005_artist_verification_and_cancellation.sql #############

-- Addendum: artist verification gate + admin event cancellation with refund
-- bookkeeping. Run this once in the Supabase SQL Editor.

-- ============ ARTIST VERIFICATION ============

create type artist_status as enum ('pending', 'approved', 'rejected');

alter table public.profiles add column if not exists artist_status artist_status;
alter table public.profiles add column if not exists evidence_url text;

-- Grandfather existing artist accounts so this doesn't lock out anyone
-- already using the app - only new signups start out pending.
update public.profiles set artist_status = 'approved'
where role = 'artist' and artist_status is null;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, username, role, date_of_birth, artist_status)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)),
    coalesce((new.raw_user_meta_data->>'role')::user_role, 'fan'),
    nullif(new.raw_user_meta_data->>'date_of_birth', '')::date,
    case
      when coalesce((new.raw_user_meta_data->>'role')::user_role, 'fan') = 'artist'
      then 'pending'::artist_status
      else null
    end
  );
  return new;
end;
$$;

drop policy if exists "Artists can insert their own events" on public.events;
create policy "Approved artists can insert their own events" on public.events
  for insert with check (
    auth.uid() = artist_id
    and exists (
      select 1 from public.profiles
      where id = auth.uid() and artist_status = 'approved'
    )
  );

drop policy if exists "Artists can insert their own content" on public.content_posts;
create policy "Approved artists can insert their own content" on public.content_posts
  for insert with check (
    auth.uid() = artist_id
    and exists (
      select 1 from public.profiles
      where id = auth.uid() and artist_status = 'approved'
    )
  );

-- ============ ADMIN EVENT CANCELLATION ============
-- No real payment processor exists yet, so "refunded" is a bookkeeping flag
-- for the admin to act on manually (bank transfer etc.), not a real
-- transaction. Cancelling an event with tickets sold soft-deletes it
-- (active=false, cancelled=true) rather than hard-deleting, so the ticket
-- rows survive as a record of who's owed a refund.

alter table public.events add column if not exists cancelled boolean not null default false;
alter table public.tickets add column if not exists refunded boolean not null default false;


-- ############# addendum_006_stripe_payments.sql #############

-- Addendum 006: real payments via Stripe Connect.
-- Run this once in the Supabase SQL Editor.
--
-- This migration does four things:
--   1. Adds Stripe linkage columns to profiles and tickets.
--   2. Moves capacity accounting to an atomic reserve/release model so
--      simultaneous checkouts can't oversell an event.
--   3. Makes fulfilment a single idempotent transaction (ticket + discount
--      usage together), safe against Stripe's webhook retries.
--   4. Closes holes that become money bugs once real payments exist:
--      client-set prices, deletable paid events, client-burnable promo codes.

-- ============ STRIPE LINKAGE ============

alter table public.profiles add column if not exists stripe_account_id text;
alter table public.profiles add column if not exists stripe_payouts_ready boolean not null default false;

alter table public.tickets add column if not exists stripe_session_id text;
alter table public.tickets add column if not exists stripe_payment_intent_id text;
alter table public.tickets add column if not exists application_fee_cents integer not null default 0;
-- Snapshot of the artist's connected account at purchase time. events.artist_id
-- is "on delete set null", so without this a deleted artist would orphan the
-- payout/refund linkage for money already taken.
alter table public.tickets add column if not exists stripe_account_id text;

-- Idempotency anchor for webhook retries: a replayed checkout.session.completed
-- must not create a second ticket.
create unique index if not exists tickets_stripe_session_id_key
  on public.tickets (stripe_session_id)
  where stripe_session_id is not null;

-- ============ CAPACITY: ATOMIC RESERVE / RELEASE ============
-- events.sold now means "reserved or sold". It is claimed when a checkout
-- session is created and released if that session expires or fails, so two
-- fans racing for the last seat can't both win.
--
-- The old INSERT trigger is dropped: capacity is now owned by these functions
-- alone, otherwise fulfilment would double-count what checkout already reserved.

drop trigger if exists on_ticket_created on public.tickets;
drop function if exists public.handle_new_ticket();

create or replace function public.reserve_event_capacity(p_event_id uuid, p_quantity integer)
returns boolean
language plpgsql
security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  update public.events
     set sold = sold + p_quantity
   where id = p_event_id
     and active = true
     and cancelled = false
     and sold + p_quantity <= capacity
  returning id into v_id;

  return v_id is not null;
end;
$$;

create or replace function public.release_event_capacity(p_event_id uuid, p_quantity integer)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  update public.events
     set sold = greatest(sold - p_quantity, 0)
   where id = p_event_id;
end;
$$;

-- ============ FULFILMENT: ONE IDEMPOTENT TRANSACTION ============
-- Creates the ticket and burns the promo code together. Returns the ticket id,
-- or null if this session was already fulfilled (a webhook retry, or the
-- success-page reconciliation racing the webhook - whichever arrives second is
-- a no-op that must still report success, since a 500 makes Stripe retry
-- forever).
--
-- Capacity is NOT touched here: checkout already reserved it.

create or replace function public.fulfil_ticket(
  p_user_id uuid,
  p_event_id uuid,
  p_quantity integer,
  p_price_paid numeric,
  p_discount_id uuid,
  p_stripe_session_id text,
  p_stripe_payment_intent_id text,
  p_application_fee_cents integer,
  p_stripe_account_id text
)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  v_ticket_id uuid;
begin
  insert into public.tickets (
    user_id, event_id, quantity, price_paid, discount_id,
    stripe_session_id, stripe_payment_intent_id, application_fee_cents, stripe_account_id
  )
  values (
    p_user_id, p_event_id, p_quantity, p_price_paid, p_discount_id,
    p_stripe_session_id, p_stripe_payment_intent_id, p_application_fee_cents, p_stripe_account_id
  )
  -- The unique index is partial, so the predicate has to be repeated here for
  -- Postgres to infer it.
  on conflict (stripe_session_id) where stripe_session_id is not null do nothing
  returning id into v_ticket_id;

  -- Only burn a promo use when a ticket was actually created, and enforce
  -- max_uses in the same statement rather than read-then-write, so concurrent
  -- redemptions can't blow past the cap.
  if v_ticket_id is not null and p_discount_id is not null then
    update public.discounts
       set used_count = used_count + 1
     where id = p_discount_id
       and (max_uses is null or used_count < max_uses);
  end if;

  return v_ticket_id;
end;
$$;

-- ============ HARDENING ============

-- These three run as their definer and bypass RLS, and Postgres grants EXECUTE
-- to public by default - without this a signed-in fan could call fulfil_ticket
-- directly with any price_paid they liked, which is exactly the hole this
-- migration exists to close. They are callable only by the service role.
revoke all on function public.reserve_event_capacity(uuid, integer) from public, anon, authenticated;
revoke all on function public.release_event_capacity(uuid, integer) from public, anon, authenticated;
revoke all on function public.fulfil_ticket(uuid, uuid, integer, numeric, uuid, text, text, integer, text)
  from public, anon, authenticated;

-- Tickets are now created only by the server (checkout action / webhook) via
-- the service role. A fan inserting directly could set any price_paid.
drop policy if exists "Users can buy their own tickets" on public.tickets;

-- Promo usage is burned inside fulfil_ticket now (atomically, and capped by
-- max_uses in the same statement). The old client-callable RPC is dead code and
-- would let any signed-in fan burn arbitrary codes, so it's dropped outright
-- rather than revoked - Postgres grants EXECUTE to PUBLIC by default, so
-- revoking from `authenticated` alone would leave it reachable.
drop function if exists public.increment_discount_usage(uuid);

-- An artist must not be able to destroy the record of money already taken.
-- The UI already guarded this; the policy did not, and the FK cascaded.
drop policy if exists "Artists can delete their own events" on public.events;
create policy "Artists can delete their own events without tickets" on public.events
  for delete using (
    auth.uid() = artist_id
    and not exists (select 1 from public.tickets where tickets.event_id = events.id)
  );

alter table public.tickets drop constraint if exists tickets_event_id_fkey;
alter table public.tickets add constraint tickets_event_id_fkey
  foreign key (event_id) references public.events(id) on delete restrict;


-- ############# addendum_007_fees_and_order_limits.sql #############

-- Addendum 007: per-event order limits + VAT-aware fee accounting.
-- Run this once in the Supabase SQL Editor.

-- Organisers cap how many tickets one fan can take in a single order, so a
-- hoarder can't clear a small room. Default 6 matches the previous hardcoded
-- limit, so existing events behave exactly as before.
alter table public.events
  add column if not exists max_per_order integer not null default 6;

alter table public.events
  drop constraint if exists events_max_per_order_check;
alter table public.events
  add constraint events_max_per_order_check check (max_per_order between 1 and 50);

-- The platform fee is now 5% + 21% VAT (min EUR0.25 before VAT). VAT is money
-- MadGigz collects on behalf of Hacienda rather than revenue, so it's stored
-- separately from the commission - otherwise the admin billing figures would
-- overstate what the business actually earned.
alter table public.tickets
  add column if not exists application_fee_vat_cents integer not null default 0;

-- fulfil_ticket gains the VAT parameter. The previous 9-argument version must
-- be dropped first: adding a 10th parameter with a default would otherwise
-- create a second overload, and Postgres rejects 9-argument calls as ambiguous
-- once both exist.
drop function if exists public.fulfil_ticket(uuid, uuid, integer, numeric, uuid, text, text, integer, text);

-- Same idempotency contract as before: returns the new ticket id, or null if
-- this session was already fulfilled.
create or replace function public.fulfil_ticket(
  p_user_id uuid,
  p_event_id uuid,
  p_quantity integer,
  p_price_paid numeric,
  p_discount_id uuid,
  p_stripe_session_id text,
  p_stripe_payment_intent_id text,
  p_application_fee_cents integer,
  p_stripe_account_id text,
  p_application_fee_vat_cents integer default 0
)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  v_ticket_id uuid;
begin
  insert into public.tickets (
    user_id, event_id, quantity, price_paid, discount_id,
    stripe_session_id, stripe_payment_intent_id,
    application_fee_cents, application_fee_vat_cents, stripe_account_id
  )
  values (
    p_user_id, p_event_id, p_quantity, p_price_paid, p_discount_id,
    p_stripe_session_id, p_stripe_payment_intent_id,
    p_application_fee_cents, p_application_fee_vat_cents, p_stripe_account_id
  )
  on conflict (stripe_session_id) where stripe_session_id is not null do nothing
  returning id into v_ticket_id;

  if v_ticket_id is not null and p_discount_id is not null then
    update public.discounts
       set used_count = used_count + 1
     where id = p_discount_id
       and (max_uses is null or used_count < max_uses);
  end if;

  return v_ticket_id;
end;
$$;

-- Server-only, same as the original: these bypass RLS and must never be
-- callable by a signed-in fan.
revoke all on function public.fulfil_ticket(uuid, uuid, integer, numeric, uuid, text, text, integer, text, integer)
  from public, anon, authenticated;


-- ############# addendum_008_artist_bio_photo.sql #############

-- Addendum: lets artists personalize their public profile with a short bio
-- and a photo, separate from the private verification "evidence" upload.
-- Run this once in the Supabase SQL Editor.

alter table public.profiles add column if not exists artist_bio text;
alter table public.profiles add column if not exists artist_photo_url text;

-- No RLS changes needed: "Profiles are viewable by everyone" (select) and
-- "Users can update own profile" (update, auth.uid() = id) already cover
-- these two columns like every other profile field.


-- ############# addendum_009_hide_refunded_tickets.sql #############

-- Addendum: lets a fan clear a refunded ticket off their own Tickets list.
-- The ticket row itself is never deleted - it's the record of money that
-- moved, already relied on by admin billing/event-detail reporting - this
-- just adds a per-user "hide from my list" flag.
-- Run this once in the Supabase SQL Editor.

alter table public.tickets add column if not exists hidden_at timestamptz;

-- No RLS policy needed: hiding is done through a server action using the
-- admin client (which bypasses RLS), with ownership + refunded-status
-- checked in application code - see hideRefundedTicket in
-- src/app/(app)/saved/actions.ts. A client-writable RLS policy would let a
-- signed-in fan hide any column on the row via a raw PATCH, not just
-- hidden_at, which a server action avoids entirely.


-- ############# addendum_010_username_rules.sql #############

-- Usernames are shown publicly (Explore artist search renders "@username"), so
-- they need to read as handles rather than free text. Two parts: clean up what
-- already exists, then stop new ones getting in.
--
-- The rule is deliberately case-preserving. Existing accounts like "Frejar" and
-- "Kevinteo" are perfectly good handles; the problem being fixed is whitespace,
-- and lowercasing everything would rename real users for no reason.
--
-- Run this in the Supabase SQL editor.

-- 1. Strip whitespace from existing usernames. Today this affects exactly one
--    row ("Hard Fuse" -> "HardFuse"); written generally so it stays correct if
--    more slip in before this runs.
update public.profiles
set username = regexp_replace(username, '\s', '', 'g')
where username ~ '\s';

-- 2. Anything still outside the rule after step 1 would fail the constraint
--    below and abort the whole migration, so surface it rather than guessing at
--    a fix. If this raises, inspect those rows and correct them by hand first.
do $$
declare
  bad_count integer;
  bad_list text;
begin
  select count(*), string_agg(username, ', ')
  into bad_count, bad_list
  from public.profiles
  where username !~ '^[A-Za-z0-9._-]{3,30}$';

  if bad_count > 0 then
    raise exception 'Fix these usernames before adding the constraint: %', bad_list;
  end if;
end $$;

-- 3. Enforce it for real. handle_new_user() copies username straight out of
--    auth signup metadata, so validation in the signup form alone can be
--    bypassed by calling the API directly - this is what actually holds.
alter table public.profiles
  add constraint profiles_username_format
  check (username ~ '^[A-Za-z0-9._-]{3,30}$');


-- ############# addendum_011_username_uniqueness.sql #############

-- "HardFuse" and "hardfuse" are the same handle to anyone reading "@username"
-- in Explore search, so only one of them should exist. Capitals stay allowed
-- (addendum_010 is case-preserving on purpose) - this is about collisions.
--
-- Run this in the Supabase SQL editor.

-- 1. Refuse to continue if two rows would collide, rather than letting the
--    index creation fail with a less obvious error.
do $$
declare
  dupes text;
begin
  select string_agg(username, ', ')
  into dupes
  from public.profiles
  where lower(username) in (
    select lower(username) from public.profiles group by lower(username) having count(*) > 1
  );

  if dupes is not null then
    raise exception 'Resolve these colliding usernames first: %', dupes;
  end if;
end $$;

-- 2. The actual guarantee. A pre-check in the signup form can always be beaten
--    by two people submitting at the same moment; this is what makes it true.
create unique index if not exists profiles_username_lower_key
  on public.profiles (lower(username));

-- 3. Lets the signup form check availability before submitting.
--
--    This exists instead of a PostgREST filter because usernames may contain
--    underscores, and "_" is a single-character wildcard in LIKE/ILIKE - a
--    check for "hard_fuse" would match "hardXfuse" and wrongly report it taken.
--    Comparing inside the function avoids pattern matching entirely.
--
--    No new information is exposed: profiles are already world-readable and
--    usernames are shown publicly in Explore search results.
create or replace function public.username_available(candidate text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1 from public.profiles where lower(username) = lower(trim(candidate))
  );
$$;

grant execute on function public.username_available(text) to anon, authenticated;


-- ############# addendum_012_event_artists.sql #############

-- events.lineup is a text[] of plain names, so a lineup entry has no connection
-- to an account even when that act is on MadGigz. This adds the real link.
--
-- Deliberately a join table rather than more columns on events: venues and
-- promoters will need the same "profiles associated with an event, distinct
-- from who owns it" shape, and this is that shape.
--
-- Run this in the Supabase SQL editor.

create table if not exists public.event_artists (
  event_id uuid not null references public.events(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, profile_id)
);

-- Looking up "which shows is this artist tagged on" is the public-profile
-- query, so it needs its own index - the primary key only helps the other way.
create index if not exists event_artists_profile_id_idx
  on public.event_artists (profile_id);

alter table public.event_artists enable row level security;

create policy "Event tags are viewable by everyone" on public.event_artists
  for select using (true);

-- Only the show's owner can tag or untag. Being tagged grants association,
-- never management - that distinction is the whole point.
create policy "Event owners can tag artists" on public.event_artists
  for insert with check (
    exists (select 1 from public.events e where e.id = event_id and e.artist_id = auth.uid())
  );

create policy "Event owners can untag artists" on public.event_artists
  for delete using (
    exists (select 1 from public.events e where e.id = event_id and e.artist_id = auth.uid())
  );

-- The existing insert policy is `with check (auth.uid() = artist_id)` and never
-- checks the event, so today any artist can attach a post to anyone's show.
-- Tagging is the point at which that has to become true rather than merely
-- unadvertised: post if you own the show, or if you were tagged on it.
drop policy if exists "Artists can insert their own content" on public.content_posts;

create policy "Artists can post on their own or tagged shows" on public.content_posts
  for insert with check (
    auth.uid() = artist_id
    and (
      exists (select 1 from public.events e where e.id = event_id and e.artist_id = auth.uid())
      or exists (
        select 1 from public.event_artists ea
        where ea.event_id = content_posts.event_id and ea.profile_id = auth.uid()
      )
    )
  );


-- ############# addendum_013_fix_content_post_policy.sql #############

-- Fixes a gap left by addendum_012.
--
-- That migration dropped "Artists can insert their own content" - the name from
-- schema.sql - but addendum_005 had already replaced it with "Approved artists
-- can insert their own content". So the drop was a no-op, the old policy
-- survived, and because permissive policies are OR'd together it kept letting
-- any approved artist post on any show. Verified: an artist neither owning nor
-- tagged on a show could still attach content to it.
--
-- This drops the policy that actually exists and folds its approved-artist
-- requirement into the ownership/tag check, so exactly one insert policy
-- remains.
--
-- Run this in the Supabase SQL editor.

drop policy if exists "Approved artists can insert their own content" on public.content_posts;
drop policy if exists "Artists can post on their own or tagged shows" on public.content_posts;

create policy "Approved artists can post on their own or tagged shows" on public.content_posts
  for insert with check (
    auth.uid() = artist_id
    -- Kept from addendum_005: posting is for approved artists only.
    and exists (
      select 1 from public.profiles
      where id = auth.uid() and artist_status = 'approved'
    )
    and (
      exists (
        select 1 from public.events e
        where e.id = content_posts.event_id and e.artist_id = auth.uid()
      )
      or exists (
        select 1 from public.event_artists ea
        where ea.event_id = content_posts.event_id and ea.profile_id = auth.uid()
      )
    )
  );


-- ############# addendum_014_venues_and_genres.sql #############

-- Venues and genres become real data instead of free text on events.
--
-- Today events.venue is a plain string: the same room can be spelled several
-- ways, has no address, and can't be reported on. events.category is the same
-- problem for genre - "Rock" and "rock" are already both in the data.
--
-- Run this in the Supabase SQL editor.

-- ============ VENUES ============

create table if not exists public.venues (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text,
  -- City is stored per venue from the start even though everything is Madrid
  -- today. Opening a second city later is then a filter change, not a
  -- migration.
  city text not null default 'Madrid',
  postal_code text,
  capacity integer,
  -- For putting an address on a ticket and linking out to maps later.
  latitude numeric(9,6),
  longitude numeric(9,6),
  -- Artists can add a venue that isn't listed yet (the "Other" path). Those
  -- arrive with no address and unverified, for an admin to complete.
  verified boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Stops "Sala But" and "sala but" both existing. Scoped by city because the
-- same venue name in two cities is a different room.
create unique index if not exists venues_name_city_key
  on public.venues (lower(name), lower(city));

alter table public.events
  add column if not exists venue_id uuid references public.venues(id) on delete set null;

-- Fold every distinct venue string already on events into a real row. All
-- arrive unverified with no address: the admin adds addresses and verifies,
-- which is exactly the cleanup pass this is meant to enable. Capacity is left
-- null on purpose - an event's ticket allocation is not the room's capacity.
insert into public.venues (name, city, verified)
select distinct on (lower(e.venue), lower(coalesce(e.city, 'Madrid')))
       e.venue, coalesce(e.city, 'Madrid'), false
from public.events e
where e.venue is not null and btrim(e.venue) <> ''
on conflict do nothing;

update public.events e
set venue_id = v.id
from public.venues v
where lower(v.name) = lower(e.venue)
  and lower(v.city) = lower(coalesce(e.city, 'Madrid'))
  and e.venue_id is null;

-- ============ GENRES ============

create table if not exists public.genres (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  sort_order integer not null default 100
);

create unique index if not exists genres_name_key on public.genres (lower(name));

insert into public.genres (name, sort_order) values
  ('Rock', 10), ('Indie', 20), ('Pop', 30), ('Electronic', 40),
  ('Hip-Hop', 50), ('Jazz', 60), ('Funk & Soul', 70), ('Punk', 80),
  ('Metal', 90), ('Singer-Songwriter', 100), ('Folk', 110), ('Flamenco', 120),
  ('Latin', 130), ('Reggaeton', 140), ('Experimental', 150), ('Classical', 160)
on conflict do nothing;

-- Same join-table shape as event_artists, so a show can span genres.
create table if not exists public.event_genres (
  event_id uuid not null references public.events(id) on delete cascade,
  genre_id uuid not null references public.genres(id) on delete cascade,
  primary key (event_id, genre_id)
);

create index if not exists event_genres_genre_id_idx on public.event_genres (genre_id);

-- Map existing free-text categories onto the list, case-insensitively so the
-- "Rock"/"rock" split collapses. "Live Music" was the catch-all default and
-- carries no genre information, so it maps to nothing.
insert into public.event_genres (event_id, genre_id)
select e.id, g.id
from public.events e
join public.genres g on lower(g.name) = lower(btrim(e.category))
on conflict do nothing;

-- ============ RLS ============

alter table public.venues enable row level security;
alter table public.genres enable row level security;
alter table public.event_genres enable row level security;

create policy "Venues are viewable by everyone" on public.venues
  for select using (true);
create policy "Genres are viewable by everyone" on public.genres
  for select using (true);
create policy "Event genres are viewable by everyone" on public.event_genres
  for select using (true);

-- No client-side writes on any of these. Venue creation is deduped and marked
-- unverified by a server action, and genre selection goes through the same
-- show-actions path as artist tagging - both use the service-role client, so
-- there is deliberately no INSERT policy here.

create policy "Event owners can set genres" on public.event_genres
  for insert with check (
    exists (select 1 from public.events e where e.id = event_id and e.artist_id = auth.uid())
  );

create policy "Event owners can unset genres" on public.event_genres
  for delete using (
    exists (select 1 from public.events e where e.id = event_id and e.artist_id = auth.uid())
  );


-- ############# addendum_015_private_artist_evidence.sql #############

-- Artist verification evidence was being uploaded into the public event-media
-- bucket, and profiles is `select using (true)`, so profiles.evidence_url was
-- readable by anyone - logged out included. Verified: an anonymous client could
-- list every artist's evidence URL and download the file. That is fine for
-- posters; it is not fine for anything someone sends to prove who they are.
--
-- Row level security is row-level, so a single column can't be hidden from a
-- policy that returns every row. The path therefore moves to its own table, and
-- profiles keeps only a harmless boolean saying whether evidence exists.
--
-- Run this in the Supabase SQL editor.

-- 1. Private bucket. No public flag, and deliberately no SELECT policy: nothing
--    but the service role reads these, and the admin panel hands out
--    short-lived signed URLs.
insert into storage.buckets (id, name, public)
values ('artist-evidence', 'artist-evidence', false)
on conflict (id) do nothing;

drop policy if exists "Artists upload their own evidence" on storage.objects;
create policy "Artists upload their own evidence" on storage.objects
  for insert with check (
    bucket_id = 'artist-evidence'
    -- First path segment must be the uploader's own id, so one artist can't
    -- write into another's folder.
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 2. The path lives here, where the default-deny of RLS actually protects it.
create table if not exists public.artist_evidence (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  storage_path text not null,
  uploaded_at timestamptz not null default now()
);

alter table public.artist_evidence enable row level security;

create policy "Artists can record their own evidence" on public.artist_evidence
  for insert with check (profile_id = auth.uid());

-- An artist may see that their own row exists. Admins read everything through
-- the service role, which bypasses RLS - there is no policy granting anyone
-- else a read, which is the point.
create policy "Artists can see their own evidence row" on public.artist_evidence
  for select using (profile_id = auth.uid());

-- 3. A boolean is all the app needs in profiles: it drives "have they finished
--    the claim form", and leaks nothing.
alter table public.profiles
  add column if not exists evidence_submitted boolean not null default false;

update public.profiles
set evidence_submitted = true
where evidence_url is not null;

-- profiles.evidence_url is intentionally left in place for now. The files it
-- points at still have to be copied into the private bucket and the public
-- originals deleted; dropping the column first would lose the only reference to
-- them. See addendum_016.


-- ############# addendum_016_drop_public_evidence_url.sql #############

-- Follow-up to addendum_015. The three existing evidence files have been copied
-- into the private artist-evidence bucket, recorded in artist_evidence, and the
-- public originals deleted - verified by fetching the old URLs anonymously and
-- getting 400s. profiles.evidence_url is now empty and nothing reads it, so the
-- column that caused the leak can go.
--
-- Run this in the Supabase SQL editor.

-- Refuse if anything still points at a public file - that would mean a copy was
-- missed and dropping the column would lose the only reference to it.
do $$
declare
  remaining integer;
begin
  select count(*) into remaining from public.profiles where evidence_url is not null;
  if remaining > 0 then
    raise exception 'Still % profile(s) with evidence_url set - migrate those files first', remaining;
  end if;
end $$;

alter table public.profiles drop column if exists evidence_url;


-- ############# addendum_017_profile_connected_flag.sql #############

-- Step 1 of 2. Run this one NOW - it is purely additive and breaks nothing.
-- Step 2 (addendum_018) is the part that actually closes the hole, and must be
-- run only AFTER the matching app code is deployed. See the note at the bottom.
--
-- Background: profiles has "select using (true)", which is a ROW policy. It
-- grants the whole row, so date_of_birth and stripe_account_id are readable by
-- anyone holding the anon key - and the anon key ships in the browser bundle,
-- so that means anyone at all. Verified with a plain curl against /rest/v1.
--
-- The app code was never the problem: every query that reads someone else's
-- profile already selects an explicit, safe column list. The hole is the REST
-- API underneath it.

-- The artist Settings sheet shows three payout states - not connected, connected
-- but unverified, and ready - so it needs to know whether an account exists.
-- It never needs the account id itself (the only use is Boolean(...)), so
-- expose exactly the boolean and nothing more. Generated + stored, so it can
-- never drift out of sync with the column it mirrors.
alter table public.profiles
  add column if not exists stripe_account_connected boolean
  generated always as (stripe_account_id is not null) stored;

-- No grant needed here: the blanket table-level SELECT that already exists
-- covers this new column. addendum_018 replaces that blanket grant with an
-- explicit list, and includes this column in it.


-- ############# addendum_018_profile_column_grants.sql #############

-- Step 2 of 2. Run this only AFTER addendum_017 and after the app code that
-- accompanies it is deployed. Running it early breaks checkout and payout
-- onboarding, because the code shipping before it still reads
-- stripe_account_id through the user's own client.
--
-- RLS picks rows; GRANTs pick columns. The two are complementary, and this is
-- the missing half. The row policy ("Profiles are viewable by everyone") stays
-- exactly as it is - browsing an artist's public page still works. What changes
-- is that two columns are no longer part of "the row" as far as anon and
-- authenticated are concerned.
--
-- service_role keeps its own grants untouched, so the admin panel is unaffected.

revoke select on public.profiles from anon, authenticated;

-- Everything a fan, an artist, or a logged-out visitor may ever see.
-- Deliberately omitted:
--   date_of_birth     - personal data, collected for the 16+ age gate and read
--                       by nothing in the app. It should never have been public.
--   stripe_account_id - replaced for UI purposes by stripe_account_connected
--                       (addendum_017). Server code reads the real id through
--                       the service-role client instead.
grant select (
  id,
  username,
  role,
  artist_name,
  artist_bio,
  artist_photo_url,
  instagram,
  tiktok,
  twitter,
  spotify,
  youtube,
  artist_status,
  evidence_submitted,
  stripe_payouts_ready,
  stripe_account_connected,
  created_at
) on public.profiles to anon, authenticated;

-- !! Once a table has column-level grants, columns added later are NOT granted
-- automatically. Any future migration that adds a publicly-readable column to
-- profiles must add it to a grant here too, or the app will start getting 403s
-- on it. That fails closed rather than open, which is the right direction, but
-- it is easy to forget - hence this shouting comment.


-- ############# addendum_019_account_deletion.sql #############

-- Account deletion (backlog #70), self-serve and admin-initiated.
--
-- The shape is forced by the foreign keys. tickets.user_id references
-- profiles(id) ON DELETE CASCADE, and profiles.id references auth.users(id)
-- ON DELETE CASCADE - so deleting the auth user cascades all the way through
-- and takes every ticket that person ever bought with it. Those are AuraSonic's
-- sales records; Spanish commercial books have to be kept for six years, and
-- GDPR art. 17(3)(b) is explicit that a legal retention obligation outranks the
-- right to erasure.
--
-- So a deleted account is scrubbed, not removed. The profile row survives as a
-- tombstone holding nothing personal - it exists only so the tickets have
-- something to point at - and the auth user is neutered rather than deleted,
-- for the same reason.
--
-- Run this in the Supabase SQL editor.

-- Set when someone asks. The account keeps working during the grace period;
-- signing in clears this, which is the whole point of having one. Accidental
-- and regretted deletions are common, and the alternative is rebuilding
-- accounts by hand from support emails.
alter table public.profiles
  add column if not exists deletion_requested_at timestamptz;

-- Set when the purge actually runs. Non-null means "this is a tombstone" - no
-- personal data left, cannot sign in, retained only to anchor the ticket rows.
alter table public.profiles
  add column if not exists deleted_at timestamptz;

-- The purge job scans for due requests, so keep that cheap. Partial: the
-- overwhelming majority of rows have this null forever.
create index if not exists profiles_deletion_requested_at_idx
  on public.profiles (deletion_requested_at)
  where deletion_requested_at is not null;

-- Both columns are readable by the account's owner (to show "deletion pending")
-- and are not personal data, so they join the public grant list from
-- addendum_018. Remember: once a table has column-level grants, new columns
-- are NOT granted automatically - this is exactly the case that comment warned
-- about.
grant select (deletion_requested_at, deleted_at) on public.profiles to anon, authenticated;

comment on column public.profiles.deletion_requested_at is
  'When the account holder (or an admin) asked for deletion. Cleared if they sign in during the 30-day grace period.';
comment on column public.profiles.deleted_at is
  'When the purge ran. The row is a tombstone from this point: no personal data, no sign-in, kept only so tickets (6-year retention) keep a valid foreign key.';


-- ############# addendum_020_house_run_events.sql #############

-- Backlog #62: shows created by MadGigz itself from the admin panel.
--
-- Two kinds, and they need different plumbing:
--
--   External-link shows - MadGigz advertises a gig sold somewhere else
--   (Entradium and friends). ticketing_mode = 'external' already covers this
--   entirely; no money moves through us, so nothing new is needed.
--
--   House shows - MadGigz sells the tickets itself, for its own nights or a
--   band it runs directly. This is the case the payments code cannot express
--   today: checkout looks up the event's artist, demands a connected Stripe
--   account, and splits the money with an application fee. A house show has no
--   artist to pay and no commission to take - the money simply belongs to the
--   platform account.
--
-- Hence an explicit flag rather than inferring it from a null artist_id. "No
-- artist attached" and "MadGigz keeps the money" are different statements, and
-- an admin can perfectly well create an external-link show for an off-platform
-- artist without it becoming a house show.
--
-- Run this in the Supabase SQL editor.

alter table public.events
  add column if not exists house_run boolean not null default false;

comment on column public.events.house_run is
  'MadGigz sells these tickets on its own account: no Stripe Connect transfer, no application fee, and refunds do not reverse a transfer. Set only from the admin panel.';

-- Existing shows are all artist-run. The default covers them, but be explicit
-- so a re-run on a partially-migrated database still lands somewhere sane.
update public.events set house_run = false where house_run is null;


-- ############# addendum_021_follows.sql #############

-- Backlog #60: fans following artists.
--
-- Run this in the Supabase SQL editor.

create table if not exists public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  artist_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, artist_id),
  -- Following yourself would inflate your own count and read as a bug on the
  -- profile. Enforced here rather than only in the UI.
  constraint follows_no_self check (follower_id <> artist_id)
);

create index if not exists follows_artist_id_idx on public.follows (artist_id);

alter table public.follows enable row level security;

-- Deliberately NOT "viewable by everyone". A follow row names two people, so a
-- public select policy would publish the whole social graph - who follows whom,
-- and when. The count is public; the list is not. Anyone can see their own
-- follows, which is all the app needs to answer "am I following this artist?".
create policy "Users can see their own follows" on public.follows
  for select using (auth.uid() = follower_id);

create policy "Users can follow" on public.follows
  for insert with check (auth.uid() = follower_id);

create policy "Users can unfollow" on public.follows
  for delete using (auth.uid() = follower_id);

-- The public number lives on the profile as a stored counter rather than being
-- counted on read. Explore renders a list of artists and would otherwise need
-- one aggregate per artist, and an aggregate over `follows` cannot work under
-- the row policy above anyway - a fan counting rows would only ever count their
-- own. A counter sidesteps both.
alter table public.profiles
  add column if not exists follower_count integer not null default 0;

-- Column-level grants mean new columns are NOT granted automatically (see
-- addendum_018, and the note in CLAUDE.md). Without this the count reads as
-- missing rather than erroring, which is the confusing failure.
grant select (follower_count) on public.profiles to anon, authenticated;

create or replace function public.sync_follower_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.profiles
      set follower_count = follower_count + 1
      where id = new.artist_id;
  elsif tg_op = 'DELETE' then
    -- greatest(...) so a counter that has drifted below zero can't go negative
    -- and start rendering "-1 followers".
    update public.profiles
      set follower_count = greatest(follower_count - 1, 0)
      where id = old.artist_id;
  end if;
  return null;
end;
$$;

drop trigger if exists follows_sync_count on public.follows;
create trigger follows_sync_count
  after insert or delete on public.follows
  for each row execute function public.sync_follower_count();

-- Backfill, so a re-run on a database that already has follows lands correctly
-- rather than leaving the counter stuck at whatever it was.
update public.profiles p
  set follower_count = coalesce(f.n, 0)
  from (select artist_id, count(*) as n from public.follows group by artist_id) f
  where p.id = f.artist_id;

comment on column public.profiles.follower_count is
  'Maintained by the follows_sync_count trigger. The follows table itself is owner-read-only, so this is the only public view of the number.';


-- ############# addendum_022_notifications.sql #############

-- Backlog #86: in-app notifications.
--
-- Rows are created by database triggers rather than by the app. The events that
-- matter here - being tagged, gaining a follower, an artist you follow
-- publishing a show - all already happen through inserts, and putting the
-- notification next to the insert means it cannot be forgotten at one of the
-- several call sites that can cause it (an artist tagging a support act, an
-- admin tagging one from the panel, and later a promoter doing the same).
--
-- Run this in the Supabase SQL editor.

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  -- Text with a check rather than a pg enum: adding a type later is an ALTER
  -- on the constraint, not a migration that has to touch a type other objects
  -- depend on.
  type text not null check (
    type in ('tagged_in_event', 'new_follower', 'followed_artist_show', 'event_upcoming')
  ),
  -- Who caused it, where relevant. on delete set null so a deleted account
  -- doesn't take the notification with it.
  actor_id uuid references public.profiles(id) on delete set null,
  event_id uuid references public.events(id) on delete cascade,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notifications_recipient_idx
  on public.notifications (recipient_id, created_at desc);

-- Stops the nightly "your gig is tomorrow" sweep sending the same reminder
-- twice if it runs more than once in a day.
create unique index if not exists notifications_upcoming_once
  on public.notifications (recipient_id, event_id)
  where type = 'event_upcoming';

alter table public.notifications enable row level security;

create policy "Users read their own notifications" on public.notifications
  for select using (auth.uid() = recipient_id);

-- Marking as read is the only thing a user may change, and only on their own.
create policy "Users mark their own notifications read" on public.notifications
  for update using (auth.uid() = recipient_id) with check (auth.uid() = recipient_id);

create policy "Users delete their own notifications" on public.notifications
  for delete using (auth.uid() = recipient_id);

-- No insert policy at all. Every row comes from the security-definer triggers
-- below or from the cron sweep on the service role, so nobody can post a
-- notification into someone else's list.

create or replace function public.notify_on_tag()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (recipient_id, type, event_id, actor_id)
  select new.profile_id, 'tagged_in_event', new.event_id, e.artist_id
  from public.events e
  where e.id = new.event_id
    -- Tagging yourself on your own show isn't news.
    and (e.artist_id is null or e.artist_id <> new.profile_id);
  return null;
end;
$$;

drop trigger if exists event_artists_notify on public.event_artists;
create trigger event_artists_notify
  after insert on public.event_artists
  for each row execute function public.notify_on_tag();

create or replace function public.notify_on_follow()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (recipient_id, type, actor_id)
  values (new.artist_id, 'new_follower', new.follower_id);
  return null;
end;
$$;

drop trigger if exists follows_notify on public.follows;
create trigger follows_notify
  after insert on public.follows
  for each row execute function public.notify_on_follow();

-- A followed artist publishing a show. Fires on insert and on an event being
-- un-hidden, since a show created hidden and revealed later is new to a fan
-- either way.
create or replace function public.notify_followers_of_show()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.artist_id is null or new.active is not true or new.cancelled then
    return null;
  end if;

  if tg_op = 'UPDATE' and old.active is true then
    return null;
  end if;

  insert into public.notifications (recipient_id, type, event_id, actor_id)
  select f.follower_id, 'followed_artist_show', new.id, new.artist_id
  from public.follows f
  where f.artist_id = new.artist_id
  -- Belt and braces: the unique index below doesn't cover this type, so guard
  -- against an update path sending a second copy.
  and not exists (
    select 1 from public.notifications n
    where n.recipient_id = f.follower_id
      and n.event_id = new.id
      and n.type = 'followed_artist_show'
  );
  return null;
end;
$$;

drop trigger if exists events_notify_followers on public.events;
create trigger events_notify_followers
  after insert or update of active on public.events
  for each row execute function public.notify_followers_of_show();


-- ############# addendum_023_ticket_sale_notifications.sql #############

-- Adds "you sold a ticket" to the notification types, so an artist hears about
-- sales without watching the Buyers tab.
--
-- One row per sale rather than a running total. The app groups them on read -
-- "12 new ticket sales for X" - which keeps the individual timestamps for the
-- cases where a handful of sales is more useful listed out than counted.
--
-- Run this in the Supabase SQL editor.

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (
  type in (
    'tagged_in_event',
    'new_follower',
    'followed_artist_show',
    'event_upcoming',
    'ticket_sold'
  )
);

create or replace function public.notify_on_ticket_sale()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  owner_id uuid;
begin
  select artist_id into owner_id from public.events where id = new.event_id;

  -- No owner means a MadGigz house show: the sale is the platform's, and the
  -- admin panel already reports it. Nobody to tell here.
  if owner_id is null then
    return null;
  end if;

  -- An artist buying a ticket to their own show shouldn't notify themselves.
  if owner_id = new.user_id then
    return null;
  end if;

  insert into public.notifications (recipient_id, type, event_id, actor_id)
  values (owner_id, 'ticket_sold', new.event_id, new.user_id);
  return null;
end;
$$;

drop trigger if exists tickets_notify_sale on public.tickets;
create trigger tickets_notify_sale
  after insert on public.tickets
  for each row execute function public.notify_on_ticket_sale();


-- ############# addendum_024_profile_update_grants.sql #############

-- Closes a live privilege escalation on public.profiles.
--
-- "Users can update own profile" (schema.sql) is:
--
--   for update using (auth.uid() = id)
--
-- which correctly stops you editing someone else's row, and says nothing at all
-- about WHICH COLUMNS you may edit on your own. Verified against the real API
-- on 10 Aug 2026 with a throwaway account: an ordinary signed-in fan could set
--
--   role              -> 'artist'      (skips the whole verification gate)
--   artist_status     -> 'approved'    (ditto, and then they can publish shows)
--   date_of_birth     -> '2020-01-01'  (defeats the 16+ age gate after signup)
--   stripe_payouts_ready -> true
--   stripe_account_id -> anything
--
-- This is the third instance of the same mistake in this project, and the exact
-- thing CLAUDE.md warns about: RLS picks ROWS, GRANTs pick COLUMNS. addendum_018
-- fixed the read half of this table. This is the write half.
--
-- Nothing server-side is affected: payout-actions.ts, account-actions.ts,
-- admin/actions.ts, the Stripe webhook and lib/account-deletion.ts all write
-- through the service-role client, which these grants do not touch.
--
-- Run this in the Supabase SQL editor.

revoke update on public.profiles from anon, authenticated;

-- Everything a person may legitimately change about themselves from the app.
-- These are the columns the two client-side writers actually set:
-- (onboarding)/signup/artist-profile/page.tsx and (app)/profile/edit/page.tsx.
--
-- Deliberately omitted, and why:
--   id, created_at        - identity. Never.
--   username              - a public handle; changing it is [[89]], which has
--                           rules (a 10-day cooldown) that a raw UPDATE cannot
--                           enforce. Until then it is set once, at signup.
--   role, artist_status   - the artist verification gate. Only an admin, or
--                           complete_onboarding() at signup, may set these.
--   date_of_birth         - the 16+ gate. Set once at signup and never edited,
--                           which is also why it is not readable (addendum_018).
--   stripe_account_id,
--   stripe_payouts_ready  - payout routing. Written only by payout-actions.ts
--                           and the account.updated webhook, both service-role.
--   follower_count        - maintained by the sync_follower_count() trigger.
--   deletion_requested_at,
--   deleted_at            - the deletion grace period. Server-side only, or
--                           someone could quietly un-schedule their own purge.
grant update (
  artist_name,
  artist_bio,
  artist_photo_url,
  instagram,
  tiktok,
  twitter,
  spotify,
  youtube,
  evidence_submitted
) on public.profiles to authenticated;

-- The policy had no WITH CHECK, so the USING clause was doing double duty. With
-- column grants in place that no longer matters much, but state it explicitly
-- rather than relying on the fallback.
drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- Same warning as addendum_018, now for the other verb: once a table has
-- column-level UPDATE grants, columns added later are NOT granted. A new
-- user-editable profile field needs adding to the list above, or saving it
-- fails with 42501.


-- ############# addendum_025_oauth_onboarding.sql #############

-- Groundwork for Google (and later Apple) sign-in.
--
-- The problem: handle_new_user() reads username, role and date_of_birth out of
-- raw_user_meta_data, which the signup form fills in. An OAuth callback carries
-- none of them - Google sends name, email and a picture. Left as it was, a
-- Google signup would have produced a profile with
--
--   username      = the email's local part, which may be >30 chars, may contain
--                   '+' and may already be taken - any of which violates
--                   addendum_010's format check or addendum_011's unique index
--                   and fails the whole signup with "Database error saving new
--                   user"
--   date_of_birth = null, silently skipping the 16+ age gate
--   role          = 'fan', with no way for an artist to say otherwise
--
-- So: the trigger learns to cope with missing metadata by parking the account
-- in an incomplete state, and a post-callback screen collects the three real
-- answers through complete_onboarding() below.
--
-- Run this in the Supabase SQL editor, AFTER addendum_024.

-- ============ 1. The incomplete flag ============

-- Defaults to true so every existing account is untouched. Only the trigger
-- below ever sets it false, and only when the metadata isn't there.
alter table public.profiles
  add column if not exists onboarding_complete boolean not null default true;

-- Column-level grants mean new columns are NOT granted automatically
-- (addendum_018). Read-only, and only for signed-in users - a logged-out
-- visitor browsing an artist page has no business knowing this.
grant select (onboarding_complete) on public.profiles to authenticated;

-- ============ 2. A trigger that survives missing metadata ============

-- Picks a username that is guaranteed to satisfy addendum_010's format check
-- and addendum_011's unique index, so an OAuth signup can never fail on it.
-- This is a placeholder: the completion screen immediately asks the person what
-- they actually want to be called, and complete_onboarding() overwrites it.
create or replace function public.placeholder_username(email text)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  base text;
  candidate text;
  attempts int := 0;
begin
  -- Strip anything the format check would reject, including the '+' in
  -- "someone+tag@gmail.com", and leave room for a numeric suffix.
  base := left(regexp_replace(split_part(coalesce(email, ''), '@', 1), '[^A-Za-z0-9._-]', '', 'g'), 20);
  if length(base) < 3 then
    base := 'gigzfan';
  end if;

  candidate := base;
  while exists (select 1 from public.profiles where lower(username) = lower(candidate)) loop
    attempts := attempts + 1;
    -- After a few collisions stop guessing politely and take a uuid slice; the
    -- loop must terminate even if someone has claimed every base+NNNN.
    if attempts > 20 then
      return left('gigz' || replace(gen_random_uuid()::text, '-', ''), 30);
    end if;
    candidate := base || floor(random() * 10000)::int::text;
  end loop;

  return candidate;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  meta_username text := new.raw_user_meta_data->>'username';
  meta_role text := new.raw_user_meta_data->>'role';
  meta_dob date := nullif(new.raw_user_meta_data->>'date_of_birth', '')::date;
  -- The email/password form always sends a username. An OAuth provider never
  -- does, and that absence is the only reliable signal we have here.
  is_oauth boolean := meta_username is null;
  final_role user_role := coalesce(meta_role::user_role, 'fan');
begin
  insert into public.profiles (
    id, username, role, date_of_birth, artist_status, onboarding_complete
  )
  values (
    new.id,
    coalesce(meta_username, public.placeholder_username(new.email)),
    final_role,
    meta_dob,
    case when final_role = 'artist' then 'pending'::artist_status else null end,
    not is_oauth
  );
  return new;
end;
$$;

-- ============ 3. The one place role and date_of_birth may be set ============

-- addendum_024 took role, date_of_birth and username away from the client, so
-- the completion screen cannot simply UPDATE its own row - which is the point.
-- This is the narrow, single-use door instead: it only works while the profile
-- is incomplete, and it enforces the same rules the signup form does, on the
-- server, where they cannot be skipped by talking to the API directly.
--
-- Returns a status code rather than raising, so the screen can put the message
-- under the right field instead of showing a Postgres error.
create or replace function public.complete_onboarding(
  p_username text,
  p_role text,
  p_date_of_birth date
)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  is_complete boolean;
  clean text := trim(coalesce(p_username, ''));
begin
  if uid is null then
    return 'not_signed_in';
  end if;

  select onboarding_complete into is_complete from public.profiles where id = uid;
  if is_complete is null then
    return 'no_profile';
  end if;
  -- Single use. Without this the RPC would be a permanent bypass of every rule
  -- addendum_024 just imposed - change your role to artist whenever you like.
  if is_complete then
    return 'already_complete';
  end if;

  if p_role not in ('fan', 'artist') then
    return 'bad_role';
  end if;
  -- Same pattern as addendum_010 and the signup form.
  if clean !~ '^[A-Za-z0-9._-]{3,30}$' then
    return 'username_invalid';
  end if;
  if p_date_of_birth is null then
    return 'dob_required';
  end if;
  -- The 16+ gate, enforced somewhere it actually holds. Until now it lived only
  -- in the signup form's JavaScript.
  if p_date_of_birth > (current_date - interval '16 years')::date then
    return 'too_young';
  end if;
  if exists (
    select 1 from public.profiles where lower(username) = lower(clean) and id <> uid
  ) then
    return 'username_taken';
  end if;

  update public.profiles set
    username = clean,
    role = p_role::user_role,
    date_of_birth = p_date_of_birth,
    -- An artist arriving through Google is as unverified as one arriving
    -- through the form: they land in the same review queue.
    artist_status = case when p_role = 'artist' then 'pending'::artist_status else null end,
    onboarding_complete = true
  where id = uid;

  return 'ok';
exception
  -- Two people can pass the check above in the same instant; addendum_011's
  -- unique index is what actually decides it.
  when unique_violation then
    return 'username_taken';
end;
$$;

revoke execute on function public.complete_onboarding(text, text, date) from public, anon;
grant execute on function public.complete_onboarding(text, text, date) to authenticated;


-- ############# addendum_026_ticket_and_event_column_grants.sql #############

-- The same mistake as addendum_024, now on tickets and events: a row policy
-- decides WHICH ROWS you may write, and nothing decides WHICH COLUMNS.
--
-- Found by scripts/security-probe.mjs on 10 Aug 2026, running as ordinary
-- signed-in users against the live database. Fans came out clean - there is no
-- fan UPDATE policy on tickets at all, so a ticket holder cannot touch their own
-- ticket. The holes are on the artist side, where a policy does exist:
--
--   "Artists can check in tickets for their own events"
--      for update using (<the event is mine>)
--
--   was named for checking in, and grants everything. An artist could set
--   price_paid to any number on their own show's tickets - which is the figure
--   /admin/billing sums into gross ticket volume and the MadGigz fee - or flip
--   refunded to true, making a paying fan's ticket vanish without a cent
--   moving.
--
--   "Artists can update their own events"
--      for update using (auth.uid() = artist_id)
--
--   let an artist set sold = 0 on a sold-out show. sold is not a display
--   counter: addendum_006 made it the atomic capacity reservation
--   ("update events set sold = sold + q where sold + q <= capacity"), so
--   zeroing it re-opens a full venue and oversells the room. house_run was
--   writable too, and that decides whether the money is transferred to the
--   artist or kept by the platform.
--
-- Run this in the Supabase SQL editor.

-- ============ TICKETS ============

revoke update on public.tickets from anon, authenticated;

-- Checking someone in at the door is the only thing an artist's browser has
-- ever needed to write here (profile/scan/page.tsx). Everything else - refunds,
-- hiding a refunded ticket, the Stripe ids, what was paid - goes through the
-- service-role client in admin/actions.ts, saved/actions.ts and the webhook.
--
-- The row policy still applies on top of this: an artist can only reach tickets
-- for their own events, and a fan can reach none.
grant update (checked_in_at) on public.tickets to authenticated;

-- ============ EVENTS ============

revoke update on public.events from anon, authenticated;

-- Hiding and unhiding a show is the one event edit the browser makes directly
-- (ManageShowModal's visibility toggle). Editing the details goes through
-- updateShow() in profile/show-actions.ts, which is a server action using the
-- service-role client and its own ownership check - so nothing legitimate
-- loses anything here.
grant update (active) on public.events to authenticated;

-- Inserting is still the artist's own (add-show/page.tsx), but only the fields
-- that form actually sends. Anything omitted keeps its column default, which
-- is what we want for sold (0) and house_run (false) - neither is the artist's
-- to declare at creation either.
revoke insert on public.events from anon, authenticated;
grant insert (
  artist_id,
  title,
  artist_name,
  venue,
  venue_id,
  city,
  event_date,
  event_time,
  price,
  currency,
  accent_color,
  category,
  image_url,
  capacity,
  max_per_order,
  description,
  lineup,
  doors,
  age_restriction,
  rating,
  ticketing_mode,
  ticketing_url
) on public.events to authenticated;

-- Deliberately NOT insertable or updatable by anyone's browser:
--   sold        - owned by the reservation RPC and the refund path.
--   house_run   - decides where the money goes; set in the admin panel only.
--   cancelled   - admin cancellation, which also issues the Stripe refunds.
--   created_at  - self-explanatory.

-- Same standing warning as addendum_018 and addendum_024: with column-level
-- grants in place, a column added later is NOT granted. A new artist-editable
-- event field has to be added to the grant above, or saving it fails with
-- 42501.


-- ############# addendum_027_feedback.sql #############

-- Backlog #94: a way for fans and artists to tell us something, and a place for
-- an admin to read it.
--
-- Deliberately called "feedback" and not "tickets" - the app already sells
-- those, /admin/billing already lists them, and a support queue sharing the
-- word would make every conversation about it ambiguous.
--
-- Run this in the Supabase SQL editor.

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),

  -- on delete set null, not cascade: someone deleting their account should not
  -- also delete the bug report that told us the checkout was broken. The
  -- message stays, attributed to nobody. See addendum_019 - the account purge
  -- is the reason this distinction matters here.
  user_id uuid references public.profiles(id) on delete set null,

  -- Text with a check, same reasoning as notifications in addendum_022: adding
  -- a category later is an ALTER on the constraint rather than a migration that
  -- touches a type other objects depend on.
  type text not null default 'idea' check (type in ('bug', 'support', 'idea')),
  message text not null check (char_length(trim(message)) between 1 and 4000),

  -- Context captured at submission rather than asked for. Someone reporting
  -- "the button doesn't work" should not also have to say which screen they
  -- were on, and the answer they'd give a week later is worse than the one the
  -- browser already knows.
  route text,
  -- Their role WHEN THEY WROTE IT. A fan who later becomes an artist shouldn't
  -- retroactively turn an old report into an artist's report - the whole point
  -- of the field is knowing which version of the app they were looking at.
  role_at_submission text,
  -- The email is copied rather than joined, so a reply is still possible after
  -- the account is gone and user_id has been nulled.
  contact_email text,

  status text not null default 'new' check (status in ('new', 'open', 'resolved')),
  admin_note text,
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- The admin queue is read newest-first and filtered by status, which is what
-- this covers. Nothing reads feedback by user, so there is no index for it.
create index if not exists feedback_status_created_idx
  on public.feedback (status, created_at desc);

alter table public.feedback enable row level security;

-- Read your own, so a "thanks, we got it" screen is possible later. Notably
-- NOT "viewable by everyone" - a support message can contain anything, and
-- this project has been caught out twice by a permissive select policy on a
-- table holding something private.
create policy "Users read their own feedback" on public.feedback
  for select using (auth.uid() = user_id);

create policy "Users can send feedback" on public.feedback
  for insert with check (auth.uid() = user_id);

-- No update or delete policy at all. Nobody edits a submission after sending
-- it, and triage (status, admin_note, resolved_*) belongs to the admin panel,
-- which goes through the service-role client.

-- Columns, not just rows - the lesson of addendum_018, 024 and 026. Without
-- this, the insert policy above would let someone submit their own feedback
-- pre-marked 'resolved', or write an admin_note into it.
revoke insert on public.feedback from anon, authenticated;
grant insert (user_id, type, message, route, role_at_submission, contact_email)
  on public.feedback to authenticated;

revoke select on public.feedback from anon, authenticated;
grant select (id, type, message, route, status, created_at, resolved_at, user_id)
  on public.feedback to authenticated;


-- ############# addendum_028_announcements.sql #############

-- Lets MadGigz itself post to the feed.
--
-- Every content_post has so far belonged to a show: event_id is not null, and
-- the reel card renders a "Tickets available now" panel pointing at it. That is
-- exactly right for an artist promoting a gig and exactly wrong for "here is
-- how the app works", which is what a brand-new signup needs and what there has
-- been no way to say.
--
-- An announcement is simply a post with no event. No new table and no
-- is_announcement flag: the absence of a show IS the distinction, and a boolean
-- that has to agree with a nullable column is a second source of truth waiting
-- to disagree with the first.
--
-- Run this in the Supabase SQL editor.

alter table public.content_posts alter column event_id drop not null;

-- show_title is not null and means nothing without a show. Default it so an
-- announcement insert doesn't have to pass an empty string by hand.
alter table public.content_posts alter column show_title set default '';

-- Admins only. Deliberately not "approved artists": the feed is a shared space,
-- and a post with no show attached carries MadGigz's own voice rather than an
-- artist's. The existing artist policy (addendum_013) cannot be used for these
-- anyway - both of its branches look up content_posts.event_id, and with a null
-- event_id they find nothing and refuse.
create policy "Admins can post announcements" on public.content_posts
  for insert with check (
    content_posts.event_id is null
    and exists (
      select 1 from public.profiles where id = auth.uid() and role = 'admin'
    )
  );

create policy "Admins can delete announcements" on public.content_posts
  for delete using (
    content_posts.event_id is null
    and exists (
      select 1 from public.profiles where id = auth.uid() and role = 'admin'
    )
  );

-- The feed reads content_posts with a plain select and the existing "Content is
-- viewable by everyone" policy already covers these, so nothing changes for
-- readers.


-- ############# addendum_029_text_announcements.sql #############

-- Lets an admin write an announcement in the panel and have it rendered on the
-- brand template, instead of uploading a pre-made image.
--
-- The template is a real CSS card (see AnnouncementCard), not a generated PNG:
-- it works on Vercel with no image toolchain, stays editable, and always looks
-- current if the brand changes. So a text announcement needs no media at all,
-- and it needs somewhere to keep the headline and the accent tint.
--
-- Run this in the Supabase SQL editor, after addendum_028.

-- A text card has no image or video. media_url was NOT NULL because every post
-- used to be an artist reel about a show.
alter table public.content_posts alter column media_url drop not null;

-- media_type still can't be null (it has a default), but for a text card it is
-- meaningless. Add a value for it rather than leaving it lying about being an
-- image. Requires extending the enum.
do $$
begin
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'media_type' and e.enumlabel = 'text'
  ) then
    alter type media_type add value 'text';
  end if;
end $$;

-- The headline (the big line) and the accent that tints the card's glow. The
-- body text reuses `caption`, which every post already has. show_title is left
-- for the generated-set marker it already carries.
alter table public.content_posts add column if not exists headline text;
alter table public.content_posts add column if not exists accent_color text;

-- content_posts is world-readable through "Content is viewable by everyone", a
-- table-level select policy rather than column grants, so new columns are
-- covered automatically here - unlike the profiles table. Nothing to grant.


-- ############# addendum_030_username_change.sql #############

-- Backlog #89 + #91: let people change their username, and sign in with it.
--
-- These are one feature. A username you can change is a public handle; a
-- username you can sign in with is a credential; and the moment it is both,
-- "what happens to the old name" has to be answered once for both. Vir decided
-- it on 9 Aug 2026: a released username is held for 10 days before anyone else
-- can claim it, so it can't be grabbed the instant an artist changes handles.
--
-- Run this in the Supabase SQL editor.

-- ============ 1. The history of released names ============

create table if not exists public.username_history (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  old_username text not null,
  released_at timestamptz not null default now()
);

-- The only read pattern is "is this name held, and by whom, in the last N days".
create index if not exists username_history_lookup
  on public.username_history (lower(old_username), released_at desc);

alter table public.username_history enable row level security;
-- No policies at all: only the security-definer functions below touch it, and
-- they run as the definer. Nobody queries this table directly from the app -
-- it would leak the previous handles of every account otherwise.

-- ============ 2. Availability now respects the cooldown ============

-- Replaces addendum_011's version. A name is available when nobody holds it
-- AND it wasn't released by SOMEONE ELSE within the last 10 days. "Someone
-- else" matters: you can always reclaim a handle you just released yourself.
create or replace function public.username_available(candidate text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    not exists (
      select 1 from public.profiles where lower(username) = lower(trim(candidate))
    )
    and not exists (
      select 1 from public.username_history h
      where lower(h.old_username) = lower(trim(candidate))
        and h.released_at > now() - interval '10 days'
        -- auth.uid() is null for a logged-out signup check, so coalesce to a
        -- value no real profile has: the cooldown then applies to everyone.
        and h.profile_id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)
    );
$$;

grant execute on function public.username_available(text) to anon, authenticated;

-- ============ 3. The rename itself ============

-- Client code cannot UPDATE profiles.username directly - addendum_024 revoked
-- that. This is the single door, and it enforces every rule server-side:
-- format, the release cooldown, and recording the old name so the cooldown can
-- see it. Returns a status string so the form can put the message on the field.
create or replace function public.change_username(p_new text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  current_name text;
  clean text := trim(coalesce(p_new, ''));
begin
  if uid is null then
    return 'not_signed_in';
  end if;

  select username into current_name from public.profiles where id = uid;
  if current_name is null then
    return 'no_profile';
  end if;

  -- A pure case change ("van" -> "Van") is allowed and not a "release": the
  -- handle is the same to everyone reading it, so it skips the history record.
  if lower(clean) = lower(current_name) then
    if clean = current_name then
      return 'unchanged';
    end if;
    update public.profiles set username = clean where id = uid;
    return 'ok';
  end if;

  if clean !~ '^[A-Za-z0-9._-]{3,30}$' then
    return 'invalid';
  end if;

  if not public.username_available(clean) then
    return 'taken';
  end if;

  -- Record the name being left behind, then take the new one. The order
  -- matters: the history row is what holds the old name for 10 days.
  insert into public.username_history (profile_id, old_username)
  values (uid, current_name);

  update public.profiles set username = clean where id = uid;
  return 'ok';
exception
  -- Two people racing for the same free name; the unique index decides it.
  when unique_violation then
    return 'taken';
end;
$$;

revoke execute on function public.change_username(text) from public, anon;
grant execute on function public.change_username(text) to authenticated;

-- ============ 4. Username -> email, for sign-in ============

-- Supabase Auth only authenticates on email. This resolves a username to the
-- address so a server action can sign the person in - it is NEVER granted to
-- anon or authenticated, so the browser cannot call it to harvest emails. Only
-- the service-role client (server-side, behind the sign-in action) may.
create or replace function public.email_for_username(candidate text)
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select u.email
  from auth.users u
  join public.profiles p on p.id = u.id
  where lower(p.username) = lower(trim(candidate))
  limit 1;
$$;

revoke execute on function public.email_for_username(text) from public, anon, authenticated;
grant execute on function public.email_for_username(text) to service_role;


-- ############# addendum_031_content_moderation.sql #############

-- Backlog #96: a way for anyone to report a feed post, a queue for an admin to
-- judge it, and a way to pull a post without destroying it.
--
-- Today a fan or artist puts a photo or video on a public feed with nothing
-- between them and it, and the only way to take one down is a developer in the
-- database. This closes that before the app is promoted.
--
-- Run this in the Supabase SQL editor.

-- ============ 1. Pulling a post, reversibly ============

-- A hidden post stays in the table - the report trail and the artist's own
-- record need it - but drops out of every public surface. Soft, so a wrongly
-- hidden post can be restored, unlike a delete.
alter table public.content_posts add column if not exists hidden_at timestamptz;

-- content_posts is world-readable via a table-level select policy, so the app
-- must filter hidden_at itself. The queries do (fetchContentPosts,
-- fetchShowContent). Nothing to grant.

-- ============ 2. The reports ============

create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  content_post_id uuid not null references public.content_posts(id) on delete cascade,
  -- on delete set null, not cascade: a reporter deleting their account should
  -- not erase the report that got a post taken down. Same call as feedback.
  reporter_id uuid references public.profiles(id) on delete set null,
  reason text not null check (reason in ('spam', 'inappropriate', 'hate', 'violence', 'other')),
  detail text check (detail is null or char_length(detail) <= 1000),
  status text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  admin_note text,
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- One report per person per post: a second tap is not a second complaint. Two
-- different people reporting the same post is two rows, which is the signal
-- that matters.
create unique index if not exists content_reports_one_per_reporter
  on public.content_reports (content_post_id, reporter_id);

-- The queue is read newest-first, filtered by status.
create index if not exists content_reports_status_created
  on public.content_reports (status, created_at desc);

alter table public.content_reports enable row level security;

-- Read your own, so the UI can show "reported" and not offer it twice. NOT
-- world-readable: who reported what is nobody else's business.
create policy "Users read their own reports" on public.content_reports
  for select using (auth.uid() = reporter_id);

create policy "Users can report" on public.content_reports
  for insert with check (auth.uid() = reporter_id);

-- No update or delete policy. Triage (status, admin_note, resolved_*) is
-- admin-only through the service-role client.

-- Columns, per the lesson of addendum_024/026: without this the insert policy
-- would let someone file a report pre-marked 'dismissed' or with an admin_note.
revoke insert on public.content_reports from anon, authenticated;
grant insert (content_post_id, reporter_id, reason, detail)
  on public.content_reports to authenticated;

revoke select on public.content_reports from anon, authenticated;
grant select (id, content_post_id, reason, status, created_at, reporter_id)
  on public.content_reports to authenticated;


-- ############# addendum_032_username_available_self.sql #############

-- addendum_032: username_available() must exclude the caller's own profile.
--
-- The bug: the profiles existence check in username_available() (addendum_030)
-- had no "and id <> auth.uid()", unlike complete_onboarding(). For a logged-OUT
-- signup that is correct - the person has no profile row yet. But two logged-IN
-- flows also use it:
--   * the OAuth "complete profile" form - handle_new_user() creates a
--     PLACEHOLDER profile from the user's email at Google sign-in, so when they
--     then type the username they actually want, it collided with their OWN
--     placeholder row and the form said "That username is taken". Real users
--     were forced into names like "FynnDinsdale1".
--   * the username-change form (profile/edit) had the same latent issue.
--
-- complete_onboarding() already excludes the caller (`id <> uid`) so the actual
-- submit would have succeeded - it was only the live availability check that lied.
--
-- Fix: exclude the caller's own row here too. auth.uid() is null for the
-- logged-out signup check, so coalesce to a uuid no real profile has - which
-- excludes nothing, exactly what we want there.
--
-- Pure create-or-replace of a security-definer function, no revoke: safe to run
-- directly on a live database (no two-phase needed).

create or replace function public.username_available(candidate text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    not exists (
      select 1 from public.profiles
      where lower(username) = lower(trim(candidate))
        and id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)
    )
    and not exists (
      select 1 from public.username_history h
      where lower(h.old_username) = lower(trim(candidate))
        and h.released_at > now() - interval '10 days'
        and h.profile_id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)
    );
$$;

grant execute on function public.username_available(text) to anon, authenticated;


-- ############# addendum_033_realtime.sql #############

-- addendum_033: turn on Supabase Realtime for the two things that go stale (#101).
--
-- Nothing in the app is live today - the notifications bell and a show's
-- sold/sold-out count only change on reload. This adds the DB side of pushing
-- those two changes to the browser: the tables have to be members of the
-- `supabase_realtime` publication before Postgres will stream their changes to
-- subscribed clients. Scoped to exactly the two tables that mislead someone
-- when stale (Rauch principle 3), not "realtime everywhere".
--
-- RLS still applies to realtime: a browser only receives a change for a row it
-- is allowed to SELECT. `notifications` is recipient-scoped
-- (addendum_022: "auth.uid() = recipient_id"), so a fan only ever hears about
-- their own bell; `events` is publicly readable, which is what we want for a
-- live sold count. So this publication membership grants no new read access -
-- it only decides which tables emit a realtime stream at all.
--
-- Safe to run on a live database: it adds tables to a publication and sets
-- replica identity. No revoke, no data change, so no two-phase needed.
--
-- Run this in the Supabase SQL editor (staging first, then prod).

-- The publication ships with every Supabase project (usually empty). Create it
-- defensively in case a bare Postgres is ever used, then add our two tables
-- only if they aren't already members - re-adding an existing member errors,
-- so this stays idempotent and can be re-run without failing.
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'events'
  ) then
    alter publication supabase_realtime add table public.events;
  end if;
end $$;

-- Why REPLICA IDENTITY FULL on notifications: the bell subscribes with the
-- filter `recipient_id=eq.<me>`. On INSERT/UPDATE the whole new row is in the
-- stream so the filter matches fine, but on DELETE only the replica-identity
-- columns are sent - by default just the primary key, which has no
-- recipient_id, so a "notification deleted" event would never reach the right
-- client. FULL puts every column in the DELETE payload so the per-user filter
-- still matches. Low write volume here, so the extra WAL is negligible.
alter table public.notifications replica identity full;

-- events is filtered by `id=eq.<event>` (the primary key), which is present in
-- the default replica identity for every operation we care about (we only ever
-- react to the sold count changing, i.e. UPDATE), so it needs no change.


-- ############# addendum_034_storage_usage.sql #############

-- addendum_034: a storage-usage figure for the admin dashboard (#100).
--
-- We're on Supabase Pro now (~100GB storage), so the point isn't to avoid a
-- bill - it's to *see* the number climb before it ever matters, and to sanity-
-- check that #96's client-side downscaling is actually keeping uploads small.
--
-- The size lives in `storage.objects` (each row carries `metadata->>'size'` in
-- bytes), but that table is in the `storage` schema, which PostgREST doesn't
-- expose - so the admin client can't just select from it. This function is the
-- bridge: a security-definer aggregate in `public`, callable over RPC, that
-- rolls the objects up per bucket. It reads only sizes and counts, never file
-- contents or paths.
--
-- Locked to service_role (the admin panel's client). Execute is revoked from
-- anon/authenticated so no logged-in user can call it - it would otherwise leak
-- the platform's total file footprint to anyone with the anon key.
--
-- Pure create-or-replace + grant, no revoke of anything in use: safe to run
-- directly on a live database.

create or replace function public.admin_storage_usage()
returns table (bucket_id text, bytes bigint, files bigint)
language sql
security definer
set search_path = public
as $$
  select
    o.bucket_id,
    -- Older objects can predate the size metadata; sum() skips the nulls and
    -- coalesce keeps a bucket of only-such-objects at 0 rather than null.
    coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint as bytes,
    count(*)::bigint as files
  from storage.objects o
  group by o.bucket_id
  order by bytes desc;
$$;

revoke all on function public.admin_storage_usage() from public, anon, authenticated;
grant execute on function public.admin_storage_usage() to service_role;


-- ############# addendum_035_stream_uid.sql #############

-- addendum_035 (#138): Cloudflare Stream video id for reels. Nullable + additive;
-- existing rows keep playing their Supabase media_url (app falls back on null).
-- content_posts uses row-level policies (world-readable), not the column GRANTs
-- profiles carries, so no extra grant is needed.
alter table public.content_posts
  add column if not exists stream_uid text;


-- ############# addendum_036_separate_tickets.sql #############
-- Addendum 036: one ticket row (and QR) per seat, not one row per order.
--
-- WHY: buying N tickets used to create a single tickets row with quantity = N
-- and one QR. That blocks per-ticket transfer (#145), per-ticket wallet passes,
-- and per-seat check-in. Now each seat is its own row (quantity 1) with its own
-- id — so the app, which already renders one card/QR/pass per ticket row and
-- refunds per row, gets separate tickets for free. The order's price and fees
-- are split evenly across the seats (remainder cents on the first seats) so the
-- rows sum back to exactly the order total — this matters because per-ticket
-- refunds refund each row's own price_paid.
--
-- SAFE TO RUN ON A LIVE DB. Two phases are NOT needed: the app code that ships
-- before this degrades fine (fulfilment calls fulfil_ticket the same way and
-- gets back the first ticket id; the refund path reads each row's price_paid,
-- which for a pre-migration single row is the whole order = today's behaviour).
-- Existing multi-quantity rows are left as-is (seat stays null); only new
-- purchases split. Run on STAGING first, verify a multi-ticket buy makes N rows
-- with N QRs, then PROD.

-- 1. Per-seat index within an order (1..N). Null on legacy single rows.
alter table public.tickets add column if not exists seat smallint;

-- 2. Idempotency moves from "one row per checkout session" to "one row per seat
--    in a session". Drop the old single-row unique index (its current name is
--    from addendum_006) and replace it with (session, seat). Without this the
--    second seat of an order would conflict on stripe_session_id and be dropped.
drop index if exists public.tickets_stripe_session_id_key;
create unique index if not exists tickets_session_seat_key
  on public.tickets (stripe_session_id, seat)
  where stripe_session_id is not null;

-- 3. Fulfilment creates N rows, one per seat, splitting money exactly.
create or replace function public.fulfil_ticket(
  p_user_id uuid,
  p_event_id uuid,
  p_quantity integer,
  p_price_paid numeric,
  p_discount_id uuid,
  p_stripe_session_id text,
  p_stripe_payment_intent_id text,
  p_application_fee_cents integer,
  p_stripe_account_id text,
  p_application_fee_vat_cents integer default 0
)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  v_qty integer := greatest(coalesce(p_quantity, 1), 1);
  v_total_cents integer := round(coalesce(p_price_paid, 0) * 100)::integer;
  v_fee_total integer := coalesce(p_application_fee_cents, 0);
  v_vat_total integer := coalesce(p_application_fee_vat_cents, 0);
  v_created integer := 0;
  v_first_ticket_id uuid;
  v_ticket_id uuid;
  v_price_cents integer;
  v_fee_cents integer;
  v_vat_cents integer;
  i integer;
begin
  for i in 1..v_qty loop
    -- Even split; the leftover cents land on the first seats so the N rows sum
    -- back to the exact order total (integer division floors, so 0..v_qty-1
    -- cents remain, handed to seats 1..remainder).
    v_price_cents := v_total_cents / v_qty + (case when i <= (v_total_cents % v_qty) then 1 else 0 end);
    v_fee_cents   := v_fee_total   / v_qty + (case when i <= (v_fee_total   % v_qty) then 1 else 0 end);
    v_vat_cents   := v_vat_total   / v_qty + (case when i <= (v_vat_total   % v_qty) then 1 else 0 end);

    insert into public.tickets (
      user_id, event_id, quantity, seat, price_paid, discount_id,
      stripe_session_id, stripe_payment_intent_id, application_fee_cents,
      stripe_account_id, application_fee_vat_cents
    )
    values (
      p_user_id, p_event_id, 1, i, v_price_cents / 100.0, p_discount_id,
      p_stripe_session_id, p_stripe_payment_intent_id, v_fee_cents,
      p_stripe_account_id, v_vat_cents
    )
    -- Partial index predicate repeated so Postgres can infer the arbiter.
    on conflict (stripe_session_id, seat) where stripe_session_id is not null do nothing
    returning id into v_ticket_id;

    if v_ticket_id is not null then
      v_created := v_created + 1;
      if v_first_ticket_id is null then
        v_first_ticket_id := v_ticket_id;
      end if;
    end if;
  end loop;

  -- One promo use per ORDER, not per seat, and only if this call actually
  -- created rows (a webhook/success-page retry conflicts on every seat and
  -- creates none). max_uses enforced in the same statement so concurrent
  -- redemptions can't blow past the cap.
  if v_created > 0 and p_discount_id is not null then
    update public.discounts
       set used_count = used_count + 1
     where id = p_discount_id
       and (max_uses is null or used_count < max_uses);
  end if;

  -- The first seat's id (callers use it only for a free-ticket redirect and a
  -- null/not-null "was anything created?" check).
  return v_first_ticket_id;
end;
$$;

-- create-or-replace keeps existing privileges, but re-assert the hardening from
-- addendum_006 so this function is never callable directly by a signed-in fan
-- (it runs security-definer and could otherwise be called with any price).
revoke all on function public.fulfil_ticket(uuid, uuid, integer, numeric, uuid, text, text, integer, text, integer)
  from public, anon, authenticated;


-- ############# addendum_037_ticket_transfers.sql #############

-- Addendum 037: transfer / gift a ticket to another fan (#145), via a one-time
-- claim link. Now that every seat is its own ticket row (addendum_036), a single
-- ticket can change hands cleanly.
--
-- WHAT MOVES: a transfer reassigns the ticket's owner (tickets.user_id) from the
-- sender to whoever claims the link. It does NOT touch price_paid, the Stripe
-- ids, application_fee_*, or the event's sold counter — so:
--   * a later refund still returns money to the ORIGINAL payer's card (the only
--     card Stripe can refund to), read from the unchanged stripe_payment_intent_id;
--   * the seat stays "sold" (an UPDATE of user_id doesn't fire on_ticket_created).
-- The ticket_transfers row is the audit trail of who held it and who claimed it.
--
-- THE QR PROBLEM (flagged in the backlog): the door scanner reads the ticket's
-- QR, which until now encoded tickets.id — a value the sender keeps a screenshot
-- of. Reassigning ownership alone would leave the sender's old screenshot still
-- scannable. So this adds tickets.qr_secret: the QR/Wallet barcode now carries
-- the SECRET, the scanner looks tickets up by it, and a claim ROTATES it — which
-- kills the sender's pre-transfer screenshot. (Two holders of the *current*
-- secret can still race the door, but check-in is single-scan-wins since the
-- addendum_036 session, so only one gets in — the same irreducible property any
-- forwardable QR has.)
--
-- SAFE TO RUN ON A LIVE DB, single phase. The app code that ships before this
-- degrades: the QR falls back to tickets.id when qr_secret is absent, the scanner
-- falls back to an id lookup, and the transfer UI/actions catch 42P01 (table
-- missing) and 42703 (column missing) and no-op. Run on STAGING first, verify a
-- transfer round-trip (send link → claim on a second account → sender's old QR
-- stops scanning, recipient's works), then PROD.

-- 1. Rotatable scan secret. Defaults to a fresh uuid per new ticket (so it is
--    NOT the public id), backfilled to the id for any existing row so its
--    already-issued QR/Wallet pass keeps scanning. NOT NULL after backfill.
alter table public.tickets add column if not exists qr_secret uuid default gen_random_uuid();
update public.tickets set qr_secret = id where qr_secret is null;
alter table public.tickets alter column qr_secret set not null;

-- The scanner looks tickets up by qr_secret; index it. (id keeps its PK index for
-- the pass route and admin, which still key on the stable id.)
create index if not exists tickets_qr_secret_idx on public.tickets (qr_secret);

-- 2. Pending / claimed / cancelled transfers.
create table if not exists public.ticket_transfers (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  from_user_id uuid not null references public.profiles(id) on delete cascade,
  to_user_id uuid references public.profiles(id) on delete set null,
  token text not null unique,
  status text not null default 'pending' check (status in ('pending', 'claimed', 'cancelled')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz
);

-- At most one live (pending) transfer per ticket — "one active transfer at a
-- time". Cancelled/claimed rows don't count, so a ticket can be re-transferred.
create unique index if not exists ticket_transfers_one_pending_per_ticket
  on public.ticket_transfers (ticket_id)
  where status = 'pending';

-- Look up a claim link by its token.
create index if not exists ticket_transfers_token_idx on public.ticket_transfers (token);

-- 3. RLS. Every WRITE goes through the service-role server actions in
--    saved/transfer-actions.ts (which check ownership, un-scanned, not-refunded,
--    event-upcoming in code — the hideRefundedTicket / check-in pattern), so no
--    insert/update/delete policy is granted to the browser. The only thing the
--    browser reads directly is "do I have a pending transfer on this ticket?",
--    to show the pending badge — hence a single owner-scoped select policy.
alter table public.ticket_transfers enable row level security;

create policy "Users can view transfers they created" on public.ticket_transfers
  for select using (auth.uid() = from_user_id);

-- Base table privilege for the select above (RLS narrows the rows). Writes are
-- deliberately NOT granted to anon/authenticated — service_role only.
grant select on public.ticket_transfers to authenticated;


-- ############# addendum_038_intro_reels.sql #############

-- Addendum 038: artist introduction reels (#143). One pinned "this is me" reel
-- per artist, shown on their profile even when they have no show to promote — so
-- discovery starts with a face and a sound, not a text bio.
--
-- WHY a flag and not "event_id is null": that null ALREADY means "MadGigz
-- announcement" (addendum_028) — the feed keys off it. An intro reel is also
-- event-less, so it needs its own marker or it would render as an announcement.
-- Hence is_intro. The feed excludes is_intro posts (they live on the profile,
-- not in For You — the #142 cold-start injection is a later, separate call);
-- the artist profile shows the one where is_intro is true.
--
-- SAFE TO RUN ON A LIVE DB, single phase. Code that ships before this degrades:
-- the feed filters is_intro in JS (absent column → undefined → treated as not
-- intro, and none exist yet), and fetchArtistIntro catches the missing column
-- (42703) and returns null. Reuses the existing content-post + Cloudflare Stream
-- pipeline — no new media plumbing. Run on STAGING first, then PROD.

alter table public.content_posts add column if not exists is_intro boolean not null default false;

-- One intro per artist. A "replace" deletes the old intro row first (see
-- profile/intro-actions.ts), so this only ever guards against a double-insert.
create unique index if not exists content_posts_one_intro_per_artist
  on public.content_posts (artist_id)
  where is_intro;

-- No new grant needed: content_posts INSERT/SELECT for authenticated is the
-- default full-table grant (addendum_026 only column-restricted tickets/events),
-- and the existing row policies already scope writes to the artist's own posts
-- ("Artists can insert their own content" / "...delete their own content") and
-- keep reads world-visible ("Content is viewable by everyone").


-- ############# addendum_039_price_tiers.sql #############

-- Addendum 039: multiple price tiers per show (#151). An event can offer several
-- ticket options at once — e.g. General €12 (max 150), VIP €20 (max 20) — each
-- with its own price, sold-cap and optional on-sale-until cutoff. The fan picks
-- one at checkout.
--
-- ADDITIVE AND OPTIONAL. An event with NO tiers behaves exactly as today: single
-- events.price / events.capacity, reserved through reserve_event_capacity. Only
-- an event that has event_tiers rows switches to per-tier pricing. For a tiered
-- event we keep events.capacity = Σ tier.capacity, events.price = the lowest tier
-- price ("from €x" on cards), and events.sold = Σ tier.sold — maintained by the
-- tier reserve/release below — so every existing sold-out / almost-gone / metrics
-- read (which all key off events.sold/capacity) stays correct without change.
--
-- MONEY PATH. Reservation moves to the tier (guarded by cap + cutoff + event
-- live), fulfilment stamps tickets.tier_id, and a refund releases that tier —
-- mirroring the reserve→fulfil→release discipline addendum_006 established for
-- events.sold (the insert trigger was dropped there; sold is counter-managed).
--
-- SAFE TO RUN ON A LIVE DB, single phase. Code that ships before this degrades:
-- checkout/fulfilment pass p_tier_id only when a tier is chosen (null otherwise),
-- tier reads catch the missing table (42P01) and fall back to the single price,
-- and no existing event has tiers so nothing changes until one is created. Run on
-- STAGING first, verify a tiered buy + refund, then PROD.

-- 1. The tiers. sold is a denormalized counter kept correct by the reserve/
--    release functions below (same pattern as events.sold).
create table if not exists public.event_tiers (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  price numeric(10,2) not null default 0,
  capacity integer not null default 0,
  sold integer not null default 0,
  available_until timestamptz,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists event_tiers_event_id_idx on public.event_tiers (event_id);

-- Which tier a ticket was bought at (#151). Null for a single-price event or any
-- ticket bought before this ran — the refund path then releases the event, not a
-- tier.
alter table public.tickets add column if not exists tier_id uuid references public.event_tiers(id);

-- 2. RLS. Tiers are public to read (like events — a browsing fan needs the price
--    list). Every WRITE goes through the service-role server actions in
--    profile/show-actions.ts / admin, which recompute events.capacity+price from
--    the tiers — so no insert/update/delete grant to the browser.
alter table public.event_tiers enable row level security;

create policy "Tiers are viewable by everyone" on public.event_tiers
  for select using (true);

grant select on public.event_tiers to anon, authenticated;

-- 3. Atomic per-tier reservation. Bumps the tier's sold (guarded by its cap and
--    cutoff, and the event being live) AND the event aggregate, in one
--    transaction. The tier UPDATE takes a row lock, so two fans racing the last
--    VIP seat can't both win — same guarantee reserve_event_capacity gives.
create or replace function public.reserve_tier_capacity(p_tier_id uuid, p_quantity integer)
returns boolean
language plpgsql
security definer set search_path = public
as $$
declare
  v_event_id uuid;
begin
  update public.event_tiers t
     set sold = t.sold + p_quantity
    from public.events e
   where t.id = p_tier_id
     and e.id = t.event_id
     and e.active = true
     and e.cancelled = false
     and (t.available_until is null or t.available_until > now())
     and t.sold + p_quantity <= t.capacity
  returning t.event_id into v_event_id;

  if v_event_id is null then
    return false;
  end if;

  update public.events set sold = sold + p_quantity where id = v_event_id;
  return true;
end;
$$;

-- Give a held tier seat back (abandoned checkout, failed async payment, refund).
-- Floors at 0 so a double-release can't drive a counter negative.
create or replace function public.release_tier_capacity(p_tier_id uuid, p_quantity integer)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_event_id uuid;
begin
  update public.event_tiers
     set sold = greatest(sold - p_quantity, 0)
   where id = p_tier_id
  returning event_id into v_event_id;

  if v_event_id is not null then
    update public.events set sold = greatest(sold - p_quantity, 0) where id = v_event_id;
  end if;
end;
$$;

-- 4. Fulfilment stamps the tier on each seat. Recreated (not overloaded) with a
--    new p_tier_id — the 10-arg signature from addendum_036 is dropped first so a
--    named-arg call that omits p_tier_id can't become ambiguous between the two.
drop function if exists public.fulfil_ticket(uuid, uuid, integer, numeric, uuid, text, text, integer, text, integer);

create or replace function public.fulfil_ticket(
  p_user_id uuid,
  p_event_id uuid,
  p_quantity integer,
  p_price_paid numeric,
  p_discount_id uuid,
  p_stripe_session_id text,
  p_stripe_payment_intent_id text,
  p_application_fee_cents integer,
  p_stripe_account_id text,
  p_application_fee_vat_cents integer default 0,
  p_tier_id uuid default null
)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  v_qty integer := greatest(coalesce(p_quantity, 1), 1);
  v_total_cents integer := round(coalesce(p_price_paid, 0) * 100)::integer;
  v_fee_total integer := coalesce(p_application_fee_cents, 0);
  v_vat_total integer := coalesce(p_application_fee_vat_cents, 0);
  v_created integer := 0;
  v_first_ticket_id uuid;
  v_ticket_id uuid;
  v_price_cents integer;
  v_fee_cents integer;
  v_vat_cents integer;
  i integer;
begin
  for i in 1..v_qty loop
    v_price_cents := v_total_cents / v_qty + (case when i <= (v_total_cents % v_qty) then 1 else 0 end);
    v_fee_cents   := v_fee_total   / v_qty + (case when i <= (v_fee_total   % v_qty) then 1 else 0 end);
    v_vat_cents   := v_vat_total   / v_qty + (case when i <= (v_vat_total   % v_qty) then 1 else 0 end);

    insert into public.tickets (
      user_id, event_id, quantity, seat, price_paid, discount_id,
      stripe_session_id, stripe_payment_intent_id, application_fee_cents,
      stripe_account_id, application_fee_vat_cents, tier_id
    )
    values (
      p_user_id, p_event_id, 1, i, v_price_cents / 100.0, p_discount_id,
      p_stripe_session_id, p_stripe_payment_intent_id, v_fee_cents,
      p_stripe_account_id, v_vat_cents, p_tier_id
    )
    on conflict (stripe_session_id, seat) where stripe_session_id is not null do nothing
    returning id into v_ticket_id;

    if v_ticket_id is not null then
      v_created := v_created + 1;
      if v_first_ticket_id is null then
        v_first_ticket_id := v_ticket_id;
      end if;
    end if;
  end loop;

  if v_created > 0 and p_discount_id is not null then
    update public.discounts
       set used_count = used_count + 1
     where id = p_discount_id
       and (max_uses is null or used_count < max_uses);
  end if;

  return v_first_ticket_id;
end;
$$;

-- Service-role only, same hardening as addendum_006/036 — these run
-- security-definer and must never be callable by a signed-in fan directly.
revoke all on function public.reserve_tier_capacity(uuid, integer) from public, anon, authenticated;
revoke all on function public.release_tier_capacity(uuid, integer) from public, anon, authenticated;
revoke all on function public.fulfil_ticket(uuid, uuid, integer, numeric, uuid, text, text, integer, text, integer, uuid)
  from public, anon, authenticated;


-- ############# addendum_040_tier_max_per_order.sql #############

-- Addendum 040: per-ticket-type "max per order" (#151 reshape). Each price tier
-- can now cap how many of THAT type one order may buy — e.g. max 2 VIP, max 4
-- General — instead of a single event-wide limit. The event-level
-- events.max_per_order stays for legacy single-price shows (no tiers); a tiered
-- checkout enforces the tier's own cap.
--
-- SAFE TO RUN ON A LIVE DB, single phase, additive. Defaults to 6 (the old
-- event default), so any tier created before this — and the checkout before it
-- deploys — behaves exactly as it did. Run on STAGING first, then PROD.

alter table public.event_tiers
  add column if not exists max_per_order integer not null default 6;


-- ############# addendum_041_tier_shared_capacity.sql #############

-- Addendum 041: ticket types share the room's capacity pool (#151 fix). An
-- artist can offer e.g. 100 General AND 20 VIP against a 100-cap room — the point
-- isn't that the type quantities sum to the capacity, it's that TOTAL sold never
-- exceeds it. So the mix floats (20 VIP + 80 General … 0 VIP + 100 General) up to
-- the shared 100.
--
-- The type's own "Available" is still a ceiling for that type; the new bit is the
-- reservation ALSO checks the event's total capacity, and rolls the type bump
-- back if the room is full. (addendum_039 only checked the type cap because back
-- then type caps were required to sum to capacity; that constraint is being
-- dropped in the app.)
--
-- SAFE TO RUN ON A LIVE DB, single phase (a function replace). Run on STAGING
-- first, verify a mixed-type buy fills to capacity and then blocks, then PROD.

create or replace function public.reserve_tier_capacity(p_tier_id uuid, p_quantity integer)
returns boolean
language plpgsql
security definer set search_path = public
as $$
declare
  v_event_id uuid;
begin
  -- 1. Reserve against the TYPE: its own availability, cutoff, and the event
  --    being live. Row-locks the tier so concurrent buyers serialize.
  update public.event_tiers t
     set sold = t.sold + p_quantity
    from public.events e
   where t.id = p_tier_id
     and e.id = t.event_id
     and e.active = true
     and e.cancelled = false
     and (t.available_until is null or t.available_until > now())
     and t.sold + p_quantity <= t.capacity
  returning t.event_id into v_event_id;

  if v_event_id is null then
    return false;
  end if;

  -- 2. Reserve against the shared ROOM capacity. If the room can't hold it, undo
  --    the type bump (same transaction) and fail — types oversubscribe the room
  --    on purpose, so this is the real total cap.
  update public.events
     set sold = sold + p_quantity
   where id = v_event_id
     and sold + p_quantity <= capacity;

  if not found then
    update public.event_tiers set sold = sold - p_quantity where id = p_tier_id;
    return false;
  end if;

  return true;
end;
$$;

revoke all on function public.reserve_tier_capacity(uuid, integer) from public, anon, authenticated;


-- ############# addendum_042_fiscal_identity.sql #############

alter table public.profiles
  add column if not exists fiscal_legal_name  text,
  add column if not exists fiscal_id          text,
  add column if not exists fiscal_id_type     text,
  add column if not exists fiscal_country     text,
  add column if not exists fiscal_address     text,
  add column if not exists fiscal_provided_at timestamptz;

-- ############# addendum_043_announcement_locale.sql #############

alter table public.content_posts
  add column if not exists headline_es text,
  add column if not exists caption_es  text;


-- ############# addendum_044_event_link_clicks.sql #############

create table if not exists public.event_link_clicks (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists event_link_clicks_event_idx
  on public.event_link_clicks (event_id);
alter table public.event_link_clicks enable row level security;
create or replace function public.record_event_link_click(p_event_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  -- Ignore anything that isn't a real event, so a bad id can't grow the table.
  if not exists (select 1 from public.events where id = p_event_id) then
    return;
  end if;
  insert into public.event_link_clicks (event_id, user_id)
  values (p_event_id, auth.uid());
end;
$$;
grant execute on function public.record_event_link_click(uuid) to anon, authenticated;


-- ############# addendum_045_event_shares.sql #############

alter table public.event_link_clicks
  add column if not exists kind text not null default 'ticket_click';
create or replace function public.record_event_share(p_event_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.events where id = p_event_id) then
    return;
  end if;
  insert into public.event_link_clicks (event_id, user_id, kind)
  values (p_event_id, auth.uid(), 'share');
end;
$$;
grant execute on function public.record_event_share(uuid) to anon, authenticated;


-- ############# addendum_046_admin_scan_madgigz_gigs.sql #############

create policy "Admins can view tickets for MadGigz events" on public.tickets
  for select to authenticated
  using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
    and exists (
      select 1 from public.events e where e.id = tickets.event_id and e.artist_id is null
    )
  );
create policy "Admins can check in tickets for MadGigz events" on public.tickets
  for update to authenticated
  using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
    and exists (
      select 1 from public.events e where e.id = tickets.event_id and e.artist_id is null
    )
  );

-- ############# addendum_047_admin_decisions.sql #############

create table if not exists public.admin_decisions (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  actor_id     uuid references public.profiles(id) on delete set null,
  actor_type   text not null default 'human' check (actor_type in ('human', 'agent')),
  action       text not null,
  subject_type text,
  subject_id   text,
  reason       text,
  confidence   real,
  disposition  text check (disposition is null or disposition in ('auto', 'escalated')),
  metadata     jsonb not null default '{}'::jsonb
);

create index if not exists admin_decisions_created_at_idx
  on public.admin_decisions (created_at desc);
create index if not exists admin_decisions_subject_idx
  on public.admin_decisions (subject_type, subject_id);

alter table public.admin_decisions enable row level security;
revoke all on public.admin_decisions from anon, authenticated;

-- ############# addendum_048_fan_preferences.sql #############

create table if not exists public.fan_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  genre_ids uuid[] not null default '{}',
  weekdays smallint[] not null default '{}',
  time_buckets text[] not null default '{}',
  capacity_buckets text[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.fan_preferences enable row level security;

create policy "Users can view their own preferences" on public.fan_preferences
  for select using (auth.uid() = user_id);
create policy "Users can set their own preferences" on public.fan_preferences
  for insert with check (auth.uid() = user_id);
create policy "Users can update their own preferences" on public.fan_preferences
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users can clear their own preferences" on public.fan_preferences
  for delete using (auth.uid() = user_id);

-- ############# addendum_049_attended_events.sql #############

create table if not exists public.attended_events (
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

alter table public.attended_events enable row level security;

create policy "Users can view their own attendance" on public.attended_events
  for select using (auth.uid() = user_id);
create policy "Users can mark their own attendance" on public.attended_events
  for insert with check (auth.uid() = user_id);
create policy "Users can unmark their own attendance" on public.attended_events
  for delete using (auth.uid() = user_id);

-- ===================== addendum_050: signup attribution =====================

-- addendum_050: where a signup came from (ad attribution)
--
-- The Meta campaign went live 16 Sep 2026 and nothing recorded which ad a
-- signup came from, so spend could not be tied to accounts. This stores the
-- `utm_*` / `fbclid` the browser arrived with, once, at the moment onboarding
-- completes.
--
-- Deliberately a separate table rather than columns on `profiles`:
--   * `profiles` carries public columns with column-level GRANTs (addendum_018)
--     and a permissive row policy. Marketing attribution is service-role-only
--     data - the category CLAUDE.md says must not sit on a table anyone can
--     select a row from.
--   * It is write-once per user, so a client cannot rewrite its own source
--     later to look like it came from a different campaign.
--
-- Run on STAGING first, then prod. The app degrades gracefully in the gap:
-- `recordSignupAttribution()` swallows 42883 (function missing) so signup keeps
-- working before this is applied.

-- ============================ 1. The table ==================================

create table if not exists public.signup_attribution (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  source text,
  medium text,
  campaign text,
  content text,
  term text,
  -- Meta's click id. Kept because it is the join key if we ever send server-side
  -- conversions back to Meta (Conversions API), and because it identifies paid
  -- Meta traffic even when the utm_* tags are stripped by a client.
  fbclid text,
  landing_path text,
  referrer text,
  created_at timestamptz not null default now()
);

-- RLS on with **no policies at all**: deny-by-default. Nothing here is readable
-- or writable with the anon key, from any session. Writes arrive through the
-- security-definer function below; reads are admin (service_role), which RLS
-- does not apply to.
alter table public.signup_attribution enable row level security;

-- Belt and braces: even if a future migration adds a permissive policy by
-- accident, there is no table grant for it to act on.
revoke all on public.signup_attribution from anon, authenticated;

create index if not exists signup_attribution_campaign_idx
  on public.signup_attribution (campaign, created_at desc);

-- ===================== 2. The one door that writes it =======================

-- Takes the whole thing as jsonb so the client cannot pass positional arguments
-- in the wrong order, and so adding a field later does not change the
-- signature (which would need a new grant).
--
-- Returns a status code rather than raising: attribution failing must never
-- break a signup, and the caller ignores the result anyway.
create or replace function public.record_signup_attribution(p_attribution jsonb)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    return 'not_signed_in';
  end if;

  -- Every value is trimmed, capped at 200 chars and emptied to null in one
  -- place. These arrive from a URL the visitor controls, so without a cap this
  -- would be an unbounded write primitive for any signed-in user.
  with v as (
    select
      nullif(left(trim(coalesce(p_attribution ->> 'source', '')), 200), '')       as source,
      nullif(left(trim(coalesce(p_attribution ->> 'medium', '')), 200), '')       as medium,
      nullif(left(trim(coalesce(p_attribution ->> 'campaign', '')), 200), '')     as campaign,
      nullif(left(trim(coalesce(p_attribution ->> 'content', '')), 200), '')      as content,
      nullif(left(trim(coalesce(p_attribution ->> 'term', '')), 200), '')         as term,
      nullif(left(trim(coalesce(p_attribution ->> 'fbclid', '')), 200), '')       as fbclid,
      nullif(left(trim(coalesce(p_attribution ->> 'landing_path', '')), 200), '') as landing_path,
      nullif(left(trim(coalesce(p_attribution ->> 'referrer', '')), 200), '')     as referrer
  )
  insert into public.signup_attribution (
    user_id, source, medium, campaign, content, term, fbclid, landing_path, referrer
  )
  select uid, v.source, v.medium, v.campaign, v.content, v.term, v.fbclid,
         v.landing_path, v.referrer
  from v
  -- Write-once. A second call is a no-op, not an overwrite.
  on conflict (user_id) do nothing;

  return 'ok';
end;
$$;

revoke execute on function public.record_signup_attribution(jsonb) from public, anon;
grant execute on function public.record_signup_attribution(jsonb) to authenticated;


-- ############# addendum_051_pro_accounts.sql #############

-- Backlog #88: pro accounts — promoters and venues, with their own web panel.
--
-- THE OWNERSHIP DECISION (the one #88 was waiting on).
--
-- `events.artist_id` means "the artist who owns and runs this show", and every
-- RLS policy keyed on `artist_id = auth.uid()` widens with it. Rather than
-- generalise that column into an owner_id/owner_type pair — which would touch
-- events, event_artists, content_posts and the whole checkout path at once —
-- a show gains a SECOND, independent owner column: `pro_account_id`.
--
--   artist_id       the performer who runs their own night (unchanged)
--   pro_account_id  the promoter/venue business that booked and sells it
--   both null       a MadGigz house show from /admin (unchanged)
--
-- The two are not alternatives to each other: a promoter's show can perfectly
-- well have a platform artist attached through `event_artists` (which is what
-- puts it on their profile and lets them post about it), exactly as an
-- admin-created show does today. What `pro_account_id` decides is who manages
-- the show and who gets paid — nothing about who is performing.
--
-- Nothing here widens RLS. The pro panel is server-rendered and reads through
-- the service-role client, exactly like /admin: the gate is `requirePro()` in
-- app code, not a row policy. So the existing artist policies keep meaning
-- precisely what they meant before, and a promoter gets no new reach through
-- the anon key.
--
-- WHY A TABLE AND NOT A `user_role` VALUE. Adding 'promoter' to the enum would
-- make every `role = 'fan'` assumption in the app wrong at once, and roles are
-- what gate the artist toolset. Pro-ness is orthogonal: a pro user is still an
-- ordinary account in the app (they browse, they hold tickets), with a panel
-- attached. Keying the table on the profile id also means the Stripe Connect
-- columns already on `profiles` serve a promoter with no new plumbing.
--
-- SAFE TO RUN ON A LIVE DB — purely additive. The app code that ships before it
-- degrades gracefully: the pro lookups catch 42P01/42703 and report "no pro
-- account", so the panel is simply unreachable until this runs.
--
-- Run in the Supabase SQL editor: STAGING first, verify, then PROD.

-- ============================ 1. The account ============================

do $$
begin
  if not exists (select 1 from pg_type where typname = 'pro_account_type') then
    create type pro_account_type as enum ('promoter', 'venue');
  end if;
end $$;

create table if not exists public.pro_accounts (
  -- Not its own id: a pro account IS a profile, which is what lets it reuse
  -- profiles.stripe_account_id for payouts and lets the same login reach both
  -- the app and the panel.
  id uuid primary key references public.profiles(id) on delete cascade,
  type pro_account_type not null,
  -- The business name, shown in the panel header and on the admin list. Kept
  -- here rather than on profiles.artist_name: a promoter is not an artist, and
  -- overloading that column would put them in artist search results.
  display_name text not null,
  -- Venue accounts only: the room they manage. A venue sees every show at this
  -- venue_id (their calendar), but takings only on the ones they booked
  -- themselves — see fetchProEvents.
  venue_id uuid references public.venues(id) on delete set null,
  -- Off-boarding without deleting the account or the shows it owns.
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  -- A venue account with no room to manage would see nothing at all, which is
  -- a broken account rather than an empty one. Promoters have no venue.
  constraint pro_accounts_venue_has_venue check (type <> 'venue' or venue_id is not null)
);

create index if not exists pro_accounts_venue_id_idx on public.pro_accounts (venue_id);

comment on table public.pro_accounts is
  'Promoter and venue business accounts (#88). Keyed on the profile id, so the same login works in the app and in /pro. Read only through the service-role client plus the self-select policy below.';

-- ====================== 2. Who owns which show ======================

alter table public.events
  add column if not exists pro_account_id uuid references public.pro_accounts(id) on delete set null;

-- "Every show this pro account owns" is the panel's main query, run on every
-- page of it; the events table has no index that helps it.
create index if not exists events_pro_account_id_idx
  on public.events (pro_account_id);

comment on column public.events.pro_account_id is
  'The promoter/venue business that manages and is paid for this show (#88). Independent of artist_id, which stays "the performer who runs their own night".';

-- ============================ 3. Locking it down ============================

alter table public.pro_accounts enable row level security;

-- Belt and braces over RLS. Supabase grants anon/authenticated on public tables
-- by default, and this table should be reachable from the browser for exactly
-- one purpose: a pro user asking "am I one?", so the app shell can show the
-- panel link. Everything else — the whole panel — goes through service_role,
-- which these revokes do not touch.
revoke all on public.pro_accounts from anon, authenticated;
grant select (id, type, display_name, venue_id, active) on public.pro_accounts to authenticated;

-- Deliberately NOT granted: created_by and created_at (who set the account up
-- and when is admin bookkeeping, not the account holder's business).

drop policy if exists "Pro users can read their own account" on public.pro_accounts;
create policy "Pro users can read their own account" on public.pro_accounts
  for select using (id = auth.uid());

-- No insert/update/delete policy at all, on purpose: pro accounts are created
-- and deactivated from /admin through the service-role client. A promoter
-- cannot make themselves a promoter, nor rename their own business, nor
-- reassign their venue.

-- ====================== 4. Backfill / sanity ======================

-- Nothing to backfill: every existing show keeps pro_account_id null and so
-- stays exactly what it was — artist-run if it has an artist_id, a MadGigz
-- house show otherwise.


-- ############# addendum_052_pro_organiser_tools.sql #############

-- #88, part 2: give promoter and venue accounts the organiser toolset in the
-- app — scan at the door, post content, hide a show.
--
-- Promoters, venues and artists are all ORGANISERS (Vir, 20 Sept 2026), so a
-- promoter standing at their own door needs the same scanner an artist gets.
-- The existing policies all key on `events.artist_id = auth.uid()`, which is
-- null for a show a promoter booked, so today they can read nothing and check in
-- nobody.
--
-- EVERY POLICY HERE IS ADDITIVE. Permissive policies are OR'd, so these sit
-- alongside the artist ones and widen nothing that already exists. Deliberately
-- NOT editing "Approved artists can post on their own or tagged shows" — that is
-- the policy addendum_012/013 got wrong twice by dropping a stale name, and a
-- separate policy cannot repeat that mistake.
--
-- Least privilege, mirroring addendum_046 (which did exactly this for admins on
-- ownerless gigs): each policy requires an ACTIVE pro account AND that the event
-- is one this account booked. A promoter still cannot touch an artist's gig, a
-- MadGigz house show, or another promoter's night — and a deactivated account
-- loses all of it at once, because `pa.active` is re-checked in every policy
-- rather than trusted from a session.
--
-- Referencing pro_accounts from inside a policy is safe: addendum_051's row
-- policy lets a caller see their own row, and `active` is in its column grant,
-- so the subquery resolves for the one row it needs and no other.
--
-- SAFE TO RUN ON A LIVE DB — purely additive, no revokes, no drops. The app
-- degrades cleanly before it runs, exactly as addendum_046's did: the scanner
-- reads no ticket (shows "invalid"), a check-in matches zero rows (shows the
-- duplicate warning), and a post insert is refused with a message. Never an
-- error, never a crash.
--
-- REQUIRES addendum_051. Run in the Supabase SQL editor: STAGING first, then
-- PROD.

-- ===================== 1. The door scanner =====================

drop policy if exists "Pro accounts can view tickets for their shows" on public.tickets;
create policy "Pro accounts can view tickets for their shows" on public.tickets
  for select to authenticated
  using (
    exists (
      select 1 from public.pro_accounts pa
      where pa.id = auth.uid() and pa.active
    )
    and exists (
      select 1 from public.events e
      where e.id = tickets.event_id and e.pro_account_id = auth.uid()
    )
  );

drop policy if exists "Pro accounts can check in tickets for their shows" on public.tickets;
create policy "Pro accounts can check in tickets for their shows" on public.tickets
  for update to authenticated
  using (
    exists (
      select 1 from public.pro_accounts pa
      where pa.id = auth.uid() and pa.active
    )
    and exists (
      select 1 from public.events e
      where e.id = tickets.event_id and e.pro_account_id = auth.uid()
    )
  );

-- No new column grant needed: addendum_026 already grants
-- `update (checked_in_at)` on tickets to authenticated, which is the only column
-- the scanner writes. So this policy widens WHICH ROWS a pro may check in and
-- nothing about which columns anyone may write.

-- ===================== 2. Posting content =====================

-- Note what is NOT required here, unlike the artist policy: artist_status =
-- 'approved'. A promoter is never an approved artist — that flag means "this
-- person is the act", and a promoter being vetted happens when MadGigz creates
-- their account by hand, which is a stronger gate than the artist self-claim it
-- would be standing in for.
drop policy if exists "Pro accounts can post on shows they booked" on public.content_posts;
create policy "Pro accounts can post on shows they booked" on public.content_posts
  for insert to authenticated with check (
    auth.uid() = artist_id
    and exists (
      select 1 from public.pro_accounts pa
      where pa.id = auth.uid() and pa.active
    )
    and exists (
      select 1 from public.events e
      where e.id = content_posts.event_id and e.pro_account_id = auth.uid()
    )
  );

-- Deleting their own post already works: "Artists can delete their own content"
-- is `auth.uid() = artist_id`, which is true of a post a promoter made. Nothing
-- to add.

-- ===================== 3. Hiding a show =====================

-- Hiding takes a show off Feed and Explore and is fully reversible; it touches
-- no money and no ticket. Deleting or cancelling deliberately stays out — a
-- cancellation refunds real people, so it remains an admin action a promoter
-- asks for, not a button they can reach past this policy.
--
-- addendum_026 already restricts `update` on events to the single column
-- `active` for authenticated, so this policy cannot become a route to editing a
-- price or a date even though `for update` reads broadly.
drop policy if exists "Pro accounts can hide their own shows" on public.events;
create policy "Pro accounts can hide their own shows" on public.events
  for update to authenticated
  using (
    pro_account_id = auth.uid()
    and exists (
      select 1 from public.pro_accounts pa
      where pa.id = auth.uid() and pa.active
    )
  );

-- ===================== 4. Deleting an empty show =====================

-- Exactly the rule an artist gets (addendum_006): you may delete a show only
-- while NOBODY has bought a ticket. Once money has moved, the row is the record
-- of it and removing the show would be destroying that record — from there it is
-- a cancellation, which refunds people and stays with MadGigz.
--
-- Worth having rather than hiding the button: ManageShowModal asks for the
-- deleted rows back, so a delete this policy refuses reports a clean error
-- instead of a false success. But a promoter tidying up a show they mistyped,
-- with nothing sold, is an ordinary thing to want and shouldn't need an email.
drop policy if exists "Pro accounts can delete their own empty shows" on public.events;
create policy "Pro accounts can delete their own empty shows" on public.events
  for delete to authenticated
  using (
    pro_account_id = auth.uid()
    and exists (
      select 1 from public.pro_accounts pa
      where pa.id = auth.uid() and pa.active
    )
    and not exists (select 1 from public.tickets where tickets.event_id = events.id)
  );

-- Not granted, on purpose: INSERT on events. A pro creates shows through /pro,
-- which writes with the service-role client behind requirePro() — so
-- events.pro_account_id stays off the column list addendum_026 grants to
-- authenticated, and nobody can point a show's payout at themselves from the
-- browser. scripts/probe-pro-accounts.mjs asserts exactly that.


-- ############# addendum_053_public_pro_profiles.sql #############

-- #88, part 3: a promoter or venue has a public profile, can be followed, and
-- their followers hear about their shows.
--
-- Vir, 20 Sept 2026: "promoters could get a good rep too." Reputation needs a
-- page worth visiting and a way to follow it, which today they have neither of.
--
-- THE PROBLEM. `pro_accounts` is deliberately private — addendum_051's policy
-- lets you read exactly one row, your own. That is right for a control table
-- (it carries `active`, which decides who reaches the panel), but it means a fan
-- looking at a promoter's profile cannot tell that this account HAS a public
-- page. The private table can't answer a public question.
--
-- THE FIX is the shape addendum_017 already established with
-- `stripe_account_connected`: a public, granted mirror column on `profiles`
-- carrying only the part everyone may see, kept in step by a trigger so it
-- cannot drift from the private source. `profiles.pro_type` says "this account
-- is a promoter / a venue / neither", and nothing else — no venue, no
-- created_by, no `active` flag to read sideways, because a deactivated account
-- simply reads as null, i.e. not a pro at all. Losing the public page is part of
-- what deactivation should mean.
--
-- `follows` needs no change: it was always profile → profile (addendum_021) with
-- no restriction on who may be followed, and `follower_count` is maintained by
-- its own trigger for any profile. Only discoverability was missing.
--
-- SAFE TO RUN ON A LIVE DB — additive, with one `create or replace` on an
-- existing function whose old behaviour is preserved exactly (see section 3).
-- Code that ships before it degrades: pro_type reads as undefined, so a promoter
-- simply has no public page yet, and followers of one get no show notification.
--
-- REQUIRES addendum_051. Run in the Supabase SQL editor: STAGING first, PROD
-- after.

-- ============ 1. The public mirror of "is this a pro account" ============

alter table public.profiles
  add column if not exists pro_type pro_account_type;

comment on column public.profiles.pro_type is
  'Public mirror of pro_accounts.type for an ACTIVE account, null otherwise (#88). Maintained by trigger — never write it directly. Exists because pro_accounts is private and "does this profile have a public page" is a public question.';

-- THE RULE FROM CLAUDE.md: profiles has column-level grants, and a column added
-- later is NOT granted automatically. Without this the page would read pro_type
-- as null for everybody and promoters would silently have no profile — the
-- mysteriously-empty-field failure, which fails closed but is easy to miss.
grant select (pro_type) on public.profiles to anon, authenticated;

-- Not granted for UPDATE to anyone: it is derived, and the trigger owns it.

-- ============ 2. Keeping it in step, in the database ============

-- A trigger rather than an application write, for the same reason
-- sync_follower_count is one: there is more than one path that changes a pro
-- account (the admin panel creates, the deactivate button updates, a cascade
-- deletes), and a mirror maintained by whichever caller remembered is a mirror
-- that drifts.
create or replace function public.sync_profile_pro_type()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    update public.profiles set pro_type = null where id = old.id;
    return old;
  end if;

  -- Deactivating takes the public page away too, which is the intent: an
  -- account MadGigz has switched off should stop being findable, not merely
  -- stop being able to sign in to the panel.
  update public.profiles
  set pro_type = case when new.active then new.type else null end
  where id = new.id;
  return new;
end;
$$;

drop trigger if exists pro_accounts_sync_profile_pro_type on public.pro_accounts;
create trigger pro_accounts_sync_profile_pro_type
  after insert or update or delete on public.pro_accounts
  for each row execute function public.sync_profile_pro_type();

-- Backfill whatever already exists, so the mirror starts true rather than
-- becoming true only on the next edit.
update public.profiles p
set pro_type = case when pa.active then pa.type else null end
from public.pro_accounts pa
where pa.id = p.id
  and p.pro_type is distinct from (case when pa.active then pa.type else null end);

-- ============ 3. Followers hear about a promoter's shows ============

-- The existing function returns early when artist_id is null, which is every
-- show a promoter books — so following one would have been a button that did
-- nothing.
--
-- The ONLY change is that the organiser is now `coalesce(artist_id,
-- pro_account_id)` instead of `artist_id`. Every other line, including the
-- UPDATE guard that stops an un-hide re-notifying and the duplicate check, is
-- carried over verbatim from addendum_022. A show with neither owner (a MadGigz
-- house show) still returns early, exactly as before, because coalesce of two
-- nulls is null.
create or replace function public.notify_followers_of_show()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  organiser uuid := coalesce(new.artist_id, new.pro_account_id);
begin
  if organiser is null or new.active is not true or new.cancelled then
    return null;
  end if;

  if tg_op = 'UPDATE' and old.active is true then
    return null;
  end if;

  insert into public.notifications (recipient_id, type, event_id, actor_id)
  select f.follower_id, 'followed_artist_show', new.id, organiser
  from public.follows f
  where f.artist_id = organiser
  -- Belt and braces: the unique index doesn't cover this type, so guard against
  -- an update path sending a second copy.
  and not exists (
    select 1 from public.notifications n
    where n.recipient_id = f.follower_id
      and n.event_id = new.id
      and n.type = 'followed_artist_show'
  );
  return null;
end;
$$;

-- The trigger itself is unchanged and does not need recreating: `create or
-- replace function` swaps the body under it. Left here as a no-op safety net in
-- case this file is ever run against a database that never had addendum_022.
drop trigger if exists events_notify_followers on public.events;
create trigger events_notify_followers
  after insert or update of active on public.events
  for each row execute function public.notify_followers_of_show();


-- ############# addendum_054_pro_locale.sql #############

-- #88, part 4: a pro account has its own language.
--
-- Vir, 20 Sept 2026: promoters and venues are third parties, not MadGigz staff,
-- so the panel should be in THEIR language — and the invite email that reaches
-- them before they have ever opened the panel has to be in it too.
--
-- WHY A COLUMN AND NOT THE LOCALE COOKIE. The app resolves language from a
-- cookie, falling back to the browser's Accept-Language (src/lib/i18n/server.ts).
-- That is right for a fan, but it cannot answer either of the two questions this
-- feature actually asks: what language do we write the invite email in, hours
-- before this person has any cookie at all; and what should the panel open in on
-- a machine MadGigz has never seen. Both are properties of the ACCOUNT, set by
-- the admin who created it, so they live on the account.
--
-- The cookie still wins for the app itself — a promoter browsing the feed is
-- just a person with a language preference. This only governs /pro and the
-- emails MadGigz sends them.
--
-- SAFE TO RUN ON A LIVE DB — additive, with a default, on a table only the
-- service-role client writes. Code shipping before it degrades to Spanish (the
-- app default) because the column reads as undefined.
--
-- REQUIRES addendum_051. Run in the Supabase SQL editor: STAGING first, PROD
-- after.

alter table public.pro_accounts
  add column if not exists locale text not null default 'es';

-- Two languages, matching src/lib/i18n/config.ts. A check rather than an enum:
-- adding a third language should be a one-line catalog change plus a one-line
-- constraint change, not a type migration with a rewrite behind it.
alter table public.pro_accounts
  drop constraint if exists pro_accounts_locale_valid;
alter table public.pro_accounts
  add constraint pro_accounts_locale_valid check (locale in ('en', 'es'));

comment on column public.pro_accounts.locale is
  'Language for the /pro panel and for MadGigz emails to this account (#88). Set when the admin creates the account, changeable by the account holder in the panel. Distinct from the app-wide locale cookie, which still governs the fan-facing app.';

-- The account holder may change their own panel language, and nothing else on
-- this row. addendum_051 deliberately gave pro_accounts no update policy at all
-- — a promoter must not be able to rename their business, reassign their venue
-- or switch themselves back on. Language is the one exception: it is a display
-- preference about themselves, with no bearing on what they can reach.
--
-- The column grant is what actually confines this. `for update ... with check`
-- restricts WHICH ROWS may be written; only the granted columns may be written
-- at all, and `locale` is the only one granted. So an UPDATE touching type,
-- display_name, venue_id or active is refused on the grant, before the policy is
-- even consulted.
grant update (locale) on public.pro_accounts to authenticated;

drop policy if exists "Pro users can set their own panel language" on public.pro_accounts;
create policy "Pro users can set their own panel language" on public.pro_accounts
  for update to authenticated
  using (id = auth.uid() and active)
  with check (id = auth.uid() and active);

-- Readable by the account holder, like the rest of their own row. Added to the
-- grant list from addendum_051 — column grants are not extended to columns added
-- later, which is the rule CLAUDE.md shouts about.
grant select (locale) on public.pro_accounts to authenticated;

-- ############# addendum_055_announcement_audience.sql #############

-- Who a MadGigz announcement is for (addendum_055). NULL (the default and every
-- existing row) = everyone; the feed filters 'fans'/'organisers' in code by the
-- viewer's role. PUBLIC column — content_posts is world-readable via a blanket
-- table grant, not the profiles column-grant regime, so no grant is needed here.
-- Additive and safe to run on a live DB.
alter table public.content_posts
  add column if not exists audience text;  -- null = everyone; 'fans'; 'organisers'

-- ############# addendum_056_refund_requests.sql #############
-- addendum_056_refund_requests.sql
--
-- Fan-initiated refund REQUESTS (#146). The policy is "final sale unless the
-- show is cancelled", and issuing a refund stays an admin action (refundTicket,
-- #51) that moves real money - but a fan had no way to ASK for one. This table
-- is that queue: a fan requests a refund on a ticket they hold, it lands in
-- /admin/refunds, and an admin approves (which fires the existing refundTicket)
-- or declines. The request never moves money on its own.
--
-- Classification: OWNER + SERVICE-ROLE. A fan reads and writes (insert, and
-- cancel = delete) only their OWN pending requests; the admin reads and resolves
-- every request through the service-role client (which bypasses RLS). Never
-- granted to anon, not world-readable; RLS keyed on auth.uid(). No explicit
-- grant needed (new public-schema tables inherit the default authenticated grant,
-- and RLS is the gate). `reason` is the fan's own free text; `admin_note`,
-- `status` and the resolution columns are written service-role only.
--
-- Safe to run on a live DB (purely additive). The app degrades gracefully until
-- this runs: the fan "request refund" write catches 42P01 (table missing) and
-- fails softly, the owned-ticket sheet simply shows no pending state, and
-- /admin/refunds shows a "run addendum_056" note.

create table if not exists public.refund_requests (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  reason text,
  status text not null default 'pending', -- pending | approved | declined
  admin_note text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id)
);

-- At most one request in flight per ticket, so a fan can't spam the queue and
-- the admin sees one row per ticket. Settled requests don't block a re-request.
create unique index if not exists refund_requests_one_pending_per_ticket
  on public.refund_requests (ticket_id) where status = 'pending';

-- The admin reads the queue filtered by status, newest first.
create index if not exists refund_requests_status_created_idx
  on public.refund_requests (status, created_at desc);

alter table public.refund_requests enable row level security;

create policy "Users can view their own refund requests" on public.refund_requests
  for select using (auth.uid() = user_id);

-- Insert only for a ticket the fan actually owns (defence in depth on top of the
-- server action's own ownership + eligibility checks).
create policy "Users can request a refund on their own ticket" on public.refund_requests
  for insert with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.tickets t
      where t.id = ticket_id and t.user_id = auth.uid()
    )
  );

-- Cancelling a request is a delete, allowed only while it is still pending.
create policy "Users can cancel their own pending request" on public.refund_requests
  for delete using (auth.uid() = user_id and status = 'pending');
-- ############# addendum_057_application_does_not_grant_artist_role.sql #############
-- Addendum 057: an artist APPLICATION no longer makes someone an artist (#209).
--
-- startArtistUpgrade used to set role='artist' + artist_status='pending' the
-- moment a fan applied, and setArtistStatus only ever wrote the status back - so
-- a rejected applicant was left at role='artist', artist_status='rejected'
-- forever. Nothing in the app serves that state: the artist tools gate on
-- approval, and the fan profile (saved shows, attended wall) is role='fan' only,
-- so those accounts had a dead-end Profile tab. Five real accounts were in it on
-- prod when this was found.
--
-- The model is now: the ROLE follows the decision, not the application. A fan
-- applies (artist_status='pending', still a fan), approval promotes to 'artist',
-- rejection returns them to 'fan'. This backfills the rows already stranded.
--
-- NO SECURITY CHANGE. Every RLS policy keys on artist_status='approved', never on
-- role, so a pending or rejected applicant could not insert an event or a content
-- post under the old shape either. This only changes what the APP shows them.
--
-- Approved artists are untouched. Admins are untouched (an admin who is also an
-- approved artist must stay in /admin).
--
-- SAFE TO RUN ON A LIVE DB, single phase. The code shipping alongside tolerates
-- both shapes - the claim-form guard and the admin queue key on artist_status,
-- not role - so running this late changes nothing except unsticking the rows.
-- Run on STAGING first, then PROD.

update public.profiles
   set role = 'fan'
 where role = 'artist'
   and artist_status in ('pending', 'rejected');

-- Expected on prod at the time of writing: 5 rows (all 'rejected'), 0 on staging.
-- Verify afterwards - this should return no rows:
--   select id, username, role, artist_status from public.profiles
--    where role = 'artist' and artist_status is distinct from 'approved';


-- ############# addendum_058_ticket_fee_retained.sql #############

-- Addendum 058: record when MadGigz KEPT its fee on a refunded ticket (#210).
--
-- Until now every refund was a full one: price back to the fan, transfer reversed,
-- application fee refunded. So /admin/billing and the event stats could drop a
-- refunded ticket from every total, commission and IVA included.
--
-- The Terms now distinguish a VOLUNTARY refund (a fan's request, accepted outside
-- cancellation / substantial change): the fan gets the price less Stripe's
-- processing fee, and MadGigz's commission is NOT refunded. That commission and
-- its IVA are still real - the IVA is still owed to Hacienda - so the reports must
-- keep counting them. This flag is how they tell the two kinds of refund apart.
--
-- Default false = every existing refunded row stays a full refund, which is what
-- each of them was.
--
-- SAFE TO RUN ON A LIVE DB, single phase, additive. tickets has table-level
-- select, so no column grant is needed (only UPDATE is column-scoped, addendum
-- 026, and this column must stay service-role-written - do NOT grant update).
-- The code shipping alongside refuses a voluntary refund until this has run (it
-- checks for the column before moving any money), and reads the column via
-- select("*"), so it tolerates the column being absent.
-- Run on STAGING first, then PROD.

alter table public.tickets
  add column if not exists fee_retained boolean not null default false;

comment on column public.tickets.fee_retained is
  'True when the ticket was refunded but MadGigz kept its application fee (voluntary refund, #210). Billing keeps counting the fee and its IVA.';


-- ############# addendum_059_friends.sql #############

-- addendum_059_friends.sql
--
-- #149 Phase A: a fan-to-fan friends graph. Mutual (request + accept), with
-- "what my friends are going to" readable ONLY by accepted friends and ONLY
-- through a security-definer function, never by opening the underlying tables.
--
-- Classification:
--   friendships        OWNER-ONLY rows: either party can read their own rows;
--                      a request is an insert by the requester; acceptance is
--                      the accept_friend_request() RPC (no UPDATE policy at all,
--                      because a permissive update policy would let a recipient
--                      rewrite who the row is between); either party deletes
--                      (decline, cancel, unfriend are all the same delete).
--   fan_preferences.share_interested  OWNER-ONLY (the table already is).
--   friend_activity()  SECURITY DEFINER. Reads tickets / saved_events /
--                      attended_events for the caller's ACCEPTED friends only.
--                      Going and Been are always shared; Interested (hearted)
--                      only when that friend's share_interested is true.
--   friend_suggestions()  SECURITY DEFINER. Friends-of-friends with a mutual
--                      count, never anyone's full friend list.
--   notifications      three new types; rows still come only from triggers.
--
-- Nothing here is publicly readable. A fan's social graph, tickets and saved
-- shows stay invisible to non-friends exactly as before.
--
-- SAFE TO RUN ON A LIVE DB, single phase, additive. The app ships first and
-- degrades until this runs: every reader catches 42P01 / 42883 and renders the
-- friends surfaces empty. Run on STAGING first, then PROD.

-- ---------------------------------------------------------------------------
-- The graph
-- ---------------------------------------------------------------------------

create table if not exists public.friendships (
  -- One row per pair, stored in canonical order so (A,B) and (B,A) can never
  -- both exist. user_a < user_b also rules out befriending yourself.
  user_a uuid not null references public.profiles(id) on delete cascade,
  user_b uuid not null references public.profiles(id) on delete cascade,
  requested_by uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  primary key (user_a, user_b),
  constraint friendships_ordered check (user_a < user_b),
  constraint friendships_requester_is_party check (requested_by in (user_a, user_b))
);

create index if not exists friendships_user_b_idx on public.friendships (user_b);

alter table public.friendships enable row level security;

create policy "Parties see their own friendships" on public.friendships
  for select using (auth.uid() in (user_a, user_b));

-- A request: you insert a pending row naming yourself as the requester. The
-- other party is whoever you like - that is what a request is.
create policy "Users send friend requests" on public.friendships
  for insert with check (
    auth.uid() = requested_by
    and auth.uid() in (user_a, user_b)
    and status = 'pending'
  );

-- Decline, cancel and unfriend are all "the row goes away", by either party.
create policy "Parties remove friendships" on public.friendships
  for delete using (auth.uid() in (user_a, user_b));

-- Deliberately NO update policy. Acceptance goes through the function below so
-- the only thing that can ever change on a row is pending -> accepted, by the
-- person who did not send it.

create or replace function public.accept_friend_request(p_requester uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null or p_requester is null or me = p_requester then
    return false;
  end if;
  update public.friendships
    set status = 'accepted', accepted_at = now()
    where user_a = least(me, p_requester)
      and user_b = greatest(me, p_requester)
      and requested_by = p_requester
      and status = 'pending';
  return found;
end;
$$;

grant execute on function public.accept_friend_request(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Privacy toggle: whether friends may see the shows I've hearted
-- ---------------------------------------------------------------------------

alter table public.fan_preferences
  add column if not exists share_interested boolean not null default true;

comment on column public.fan_preferences.share_interested is
  'When false, friend_activity() omits this fan''s saved (interested) shows. Going and been are always visible to accepted friends (#149).';

-- ---------------------------------------------------------------------------
-- What my friends are up to
-- ---------------------------------------------------------------------------

-- kind: going      = holds an unrefunded ticket, show still to come
--       interested = hearted it (saved_events), show still to come, and the
--                    friend hasn't turned share_interested off
--       been       = scanned in, or marked "I was there" (attended_events),
--                    show already happened
-- Only ACCEPTED friends of the caller, only active uncancelled shows, and an
-- optional event filter so the ticket sheet can ask about one show cheaply.
create or replace function public.friend_activity(p_event_ids uuid[] default null)
returns table (friend_id uuid, event_id uuid, kind text, event_date date)
language sql
security definer
set search_path = public
stable
as $$
  with me as (
    select auth.uid() as id
  ),
  friends as (
    select case when f.user_a = m.id then f.user_b else f.user_a end as id
    from public.friendships f, me m
    where f.status = 'accepted'
      and m.id is not null
      and m.id in (f.user_a, f.user_b)
  ),
  going as (
    select t.user_id as friend_id, t.event_id, 'going'::text as kind
    from public.tickets t
    join friends fr on fr.id = t.user_id
    join public.events e on e.id = t.event_id
    where t.refunded = false
      and t.hidden_at is null
      and e.event_date >= current_date
  ),
  interested as (
    select s.user_id as friend_id, s.event_id, 'interested'::text as kind
    from public.saved_events s
    join friends fr on fr.id = s.user_id
    join public.events e on e.id = s.event_id
    where e.event_date >= current_date
      and coalesce(
        (select p.share_interested from public.fan_preferences p where p.user_id = s.user_id),
        true
      )
  ),
  been as (
    select x.user_id as friend_id, x.event_id, 'been'::text as kind
    from (
      select t.user_id, t.event_id
      from public.tickets t
      join friends fr on fr.id = t.user_id
      where t.checked_in_at is not null
      union
      select a.user_id, a.event_id
      from public.attended_events a
      join friends fr on fr.id = a.user_id
    ) x
    join public.events e on e.id = x.event_id
    where e.event_date < current_date
  ),
  everything as (
    select * from going
    union
    select * from interested
    union
    select * from been
  )
  select u.friend_id, u.event_id, u.kind, e.event_date
  from everything u
  join public.events e on e.id = u.event_id
  where e.active = true
    and e.cancelled = false
    and (p_event_ids is null or u.event_id = any (p_event_ids));
$$;

grant execute on function public.friend_activity(uuid[]) to authenticated;

-- Friends of my friends, ranked by how many of my friends they share. Excludes
-- me, my current friends and anyone I already have a pending row with (either
-- direction). Nobody's full list is exposed: a suggestion carries a count only.
create or replace function public.friend_suggestions(p_limit integer default 10)
returns table (profile_id uuid, mutual_count integer)
language sql
security definer
set search_path = public
stable
as $$
  with me as (
    select auth.uid() as id
  ),
  mine as (
    select case when f.user_a = m.id then f.user_b else f.user_a end as id
    from public.friendships f, me m
    where f.status = 'accepted' and m.id is not null and m.id in (f.user_a, f.user_b)
  ),
  any_row as (
    select case when f.user_a = m.id then f.user_b else f.user_a end as id
    from public.friendships f, me m
    where m.id is not null and m.id in (f.user_a, f.user_b)
  ),
  theirs as (
    select case when f.user_a = mn.id then f.user_b else f.user_a end as id
    from public.friendships f
    join mine mn on mn.id in (f.user_a, f.user_b)
    where f.status = 'accepted'
  )
  select t.id as profile_id, count(*)::integer as mutual_count
  from theirs t, me m
  where t.id <> m.id
    and t.id not in (select id from any_row)
  group by t.id
  order by mutual_count desc, t.id
  limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;

grant execute on function public.friend_suggestions(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------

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
    'friend_going'
  )
);

-- "A friend is going to a show you saved" fires once per (you, friend, show)
-- however many seats they buy.
create unique index if not exists notifications_friend_going_once
  on public.notifications (recipient_id, actor_id, event_id)
  where type = 'friend_going';

create or replace function public.notify_on_friend_request()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (recipient_id, type, actor_id)
  values (
    case when new.requested_by = new.user_a then new.user_b else new.user_a end,
    'friend_request',
    new.requested_by
  );
  return null;
end;
$$;

drop trigger if exists friendships_notify_request on public.friendships;
create trigger friendships_notify_request
  after insert on public.friendships
  for each row execute function public.notify_on_friend_request();

create or replace function public.notify_on_friend_accept()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'pending' and new.status = 'accepted' then
    insert into public.notifications (recipient_id, type, actor_id)
    values (
      new.requested_by,
      'friend_accepted',
      case when new.requested_by = new.user_a then new.user_b else new.user_a end
    );
  end if;
  return null;
end;
$$;

drop trigger if exists friendships_notify_accept on public.friendships;
create trigger friendships_notify_accept
  after update of status on public.friendships
  for each row execute function public.notify_on_friend_accept();

-- A declined or cancelled request takes its "wants to be friends" line with it,
-- so nobody is left with an Accept button on a request that no longer exists.
create or replace function public.clear_friend_request_notification()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'pending' then
    delete from public.notifications
      where type = 'friend_request'
        and actor_id = old.requested_by
        and recipient_id = case when old.requested_by = old.user_a then old.user_b else old.user_a end;
  end if;
  return null;
end;
$$;

drop trigger if exists friendships_clear_request on public.friendships;
create trigger friendships_clear_request
  after delete on public.friendships
  for each row execute function public.clear_friend_request_notification();

-- The one activity notification in Phase A: a friend bought a ticket to a show
-- YOU saved. Not every ticket a friend buys - that would turn the bell into
-- noise. Going is always shared, so no share_interested check here.
create or replace function public.notify_friends_going()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.refunded then
    return null;
  end if;
  insert into public.notifications (recipient_id, type, actor_id, event_id)
  select s.user_id, 'friend_going', new.user_id, new.event_id
  from public.saved_events s
  join public.friendships f
    on f.status = 'accepted'
   and f.user_a = least(s.user_id, new.user_id)
   and f.user_b = greatest(s.user_id, new.user_id)
  where s.event_id = new.event_id
    and s.user_id <> new.user_id
  on conflict (recipient_id, actor_id, event_id) where type = 'friend_going' do nothing;
  return null;
end;
$$;

drop trigger if exists tickets_notify_friends on public.tickets;
create trigger tickets_notify_friends
  after insert on public.tickets
  for each row execute function public.notify_friends_going();


-- ############# addendum_060_friends_phase_bc.sql #############

-- addendum_060_friends_phase_bc.sql
--
-- #149 Phases B and C, on top of addendum_059.
--
-- B: sending a gig (or a spare ticket) to a friend INSIDE the app. Not a chat:
--    each is one notification row, written only by a security-definer function
--    that checks the two people are accepted friends. The optional note (140
--    chars) and the claim token ride in a new notifications.payload jsonb.
--
-- C: fan photos (#195). An attendee of a PAST show (scanned-in ticket or a
--    manual "I was there") can add up to 3 photos to it. Nothing is public until
--    the organiser approves it; the organiser can only approve or hide, never
--    edit; the fan can delete their own. Organiser = events.artist_id or
--    events.pro_account_id, or an admin.
--
-- Classification:
--   notifications.payload   owner-only (the table already is)
--   fan_photos              status='approved' rows are PUBLIC (they appear on the
--                           show page, which guests can open). Pending/hidden rows
--                           are visible only to their owner and the organiser.
--                           The public row carries user_id, which is a deliberate
--                           byline: a fan posting to a show is publishing, and a
--                           byline is avatar + username, exactly what any
--                           non-friend may already see of them.
--
-- SAFE TO RUN ON A LIVE DB, single phase, additive. Code ships first and
-- degrades: readers catch 42P01 / PGRST205 / 42883 / PGRST202 and render nothing.
-- Run on STAGING first, then PROD.

-- ---------------------------------------------------------------------------
-- Notifications: payload + four new types
-- ---------------------------------------------------------------------------

alter table public.notifications add column if not exists payload jsonb;

comment on column public.notifications.payload is
  'Per-type extras: event_shared {note}, ticket_offer {token}. Owner-only like the row.';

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
    'fan_photo_approved'
  )
);

-- "Send to a friend": one notification per recipient, only to accepted friends
-- of the caller, only for a live show. Returns how many were sent, so the UI
-- can say "Sent to 2 friends" from the read-back rather than the request.
create or replace function public.send_event_to_friends(
  p_event_id uuid,
  p_friend_ids uuid[],
  p_note text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  note text := nullif(left(btrim(coalesce(p_note, '')), 140), '');
  n integer;
begin
  if me is null or p_event_id is null then
    return 0;
  end if;
  if not exists (select 1 from public.events e where e.id = p_event_id and e.active) then
    return 0;
  end if;

  insert into public.notifications (recipient_id, type, actor_id, event_id, payload)
  select distinct f_id, 'event_shared', me, p_event_id,
         case when note is null then null else jsonb_build_object('note', note) end
  from unnest(coalesce(p_friend_ids, '{}'::uuid[])) as f_id
  join public.friendships fr
    on fr.status = 'accepted'
   and fr.user_a = least(me, f_id)
   and fr.user_b = greatest(me, f_id)
  where f_id <> me;

  get diagnostics n = row_count;
  return n;
end;
$$;

grant execute on function public.send_event_to_friends(uuid, uuid[], text) to authenticated;

-- "Send the spare ticket to a friend": the claim link already exists (#145,
-- createTransfer); this delivers it as an in-app notification to one accepted
-- friend. The token is checked to belong to a live transfer the caller created.
create or replace function public.offer_ticket_to_friend(p_friend_id uuid, p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  ev uuid;
begin
  if me is null or p_friend_id is null or p_friend_id = me or p_token is null then
    return false;
  end if;
  if not exists (
    select 1 from public.friendships fr
    where fr.status = 'accepted'
      and fr.user_a = least(me, p_friend_id)
      and fr.user_b = greatest(me, p_friend_id)
  ) then
    return false;
  end if;

  select t.event_id into ev
  from public.ticket_transfers tr
  join public.tickets t on t.id = tr.ticket_id
  where tr.token = p_token
    and tr.from_user_id = me
    and tr.status = 'pending';
  if ev is null then
    return false;
  end if;

  insert into public.notifications (recipient_id, type, actor_id, event_id, payload)
  values (p_friend_id, 'ticket_offer', me, ev, jsonb_build_object('token', p_token));
  return true;
end;
$$;

grant execute on function public.offer_ticket_to_friend(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Fan photos (#195)
-- ---------------------------------------------------------------------------

create table if not exists public.fan_photos (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  media_url text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'hidden')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null
);

create index if not exists fan_photos_event_status_idx on public.fan_photos (event_id, status, created_at desc);
create index if not exists fan_photos_user_idx on public.fan_photos (user_id, created_at desc);

-- Did this person attend this (past) show? Scanned-in ticket or a manual mark.
-- Security definer because tickets/attended_events are owner-only and this is
-- evaluated inside a policy.
create or replace function public.attended_event(p_user uuid, p_event uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.events e where e.id = p_event and e.event_date < current_date)
     and (
       exists (
         select 1 from public.tickets t
         where t.user_id = p_user and t.event_id = p_event
           and t.checked_in_at is not null and t.hidden_at is null
       )
       or exists (
         select 1 from public.attended_events a
         where a.user_id = p_user and a.event_id = p_event
       )
     );
$$;

-- Who may review photos on a show: its artist, its promoter/venue, or an admin.
create or replace function public.manages_event(p_event uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select auth.uid() is not null and (
    exists (
      select 1 from public.events e
      where e.id = p_event
        and (e.artist_id = auth.uid() or e.pro_account_id = auth.uid())
    )
    or exists (
      select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
    )
  );
$$;

alter table public.fan_photos enable row level security;

create policy "Approved fan photos are public" on public.fan_photos
  for select using (status = 'approved');

create policy "Fans see their own photos" on public.fan_photos
  for select using (auth.uid() = user_id);

create policy "Organisers see every photo on their shows" on public.fan_photos
  for select using (public.manages_event(event_id));

create policy "Attendees add photos" on public.fan_photos
  for insert with check (
    auth.uid() = user_id
    and status = 'pending'
    and public.attended_event(auth.uid(), event_id)
  );

-- Review = approve or hide. The trigger below stops anything else changing.
create policy "Organisers review photos" on public.fan_photos
  for update using (public.manages_event(event_id))
  with check (public.manages_event(event_id) and status in ('approved', 'hidden'));

create policy "Fans delete their own photos" on public.fan_photos
  for delete using (auth.uid() = user_id);

-- The 3-per-fan-per-show cap, and the "review only touches status" rule. Both
-- in a trigger rather than a policy: a count inside a policy would itself be
-- subject to RLS, and a policy cannot compare old and new.
create or replace function public.fan_photos_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.fan_photos p
        where p.user_id = new.user_id and p.event_id = new.event_id) >= 3 then
      raise exception 'fan_photos_limit' using errcode = 'check_violation';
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

drop trigger if exists fan_photos_guard on public.fan_photos;
create trigger fan_photos_guard
  before insert or update on public.fan_photos
  for each row execute function public.fan_photos_guard();

-- The organiser hears once per (fan, show) however many photos arrive; the fan
-- hears once per (show) when the first one is approved.
create unique index if not exists notifications_fan_photo_pending_once
  on public.notifications (recipient_id, actor_id, event_id)
  where type = 'fan_photo_pending';

create unique index if not exists notifications_fan_photo_approved_once
  on public.notifications (recipient_id, event_id)
  where type = 'fan_photo_approved';

create or replace function public.notify_fan_photo_pending()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (recipient_id, type, actor_id, event_id)
  select distinct r.id, 'fan_photo_pending', new.user_id, new.event_id
  from public.events e
  cross join lateral (values (e.artist_id), (e.pro_account_id)) as r(id)
  where e.id = new.event_id
    and r.id is not null
    and r.id <> new.user_id
  on conflict (recipient_id, actor_id, event_id) where type = 'fan_photo_pending' do nothing;
  return null;
end;
$$;

drop trigger if exists fan_photos_notify_pending on public.fan_photos;
create trigger fan_photos_notify_pending
  after insert on public.fan_photos
  for each row execute function public.notify_fan_photo_pending();

create or replace function public.notify_fan_photo_approved()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status <> 'approved' and new.status = 'approved' then
    insert into public.notifications (recipient_id, type, actor_id, event_id)
    values (new.user_id, 'fan_photo_approved', auth.uid(), new.event_id)
    on conflict (recipient_id, event_id) where type = 'fan_photo_approved' do nothing;
  end if;
  return null;
end;
$$;

drop trigger if exists fan_photos_notify_approved on public.fan_photos;
create trigger fan_photos_notify_approved
  after update of status on public.fan_photos
  for each row execute function public.notify_fan_photo_approved();


-- ############# addendum_061_not_attended_events.sql #############

-- addendum_061_not_attended_events.sql
--
-- The "Were you there?" prompt (#116) lists past shows a fan saved but wasn't
-- scanned in to, and only let them answer "Yes, I went" (which writes
-- attended_events). A fan who did NOT go had no way to answer, so the same shows
-- kept reappearing and the attendance signal was yes-only. This table records a
-- "No, I didn't go" so the prompt can drop that show for good AND we keep an
-- accurate not-attended signal, without ever touching the attended wall.
--
-- Kept SEPARATE from attended_events on purpose: a boolean on that table would
-- have forced every wall read to filter on a new column and regress until the
-- migration ran. A new table instead means the wall is untouched and the prompt
-- simply excludes shows in either table.
--
-- Classification: OWNER-ONLY, exactly like attended_events / saved_events - a fan
-- reads and writes only their own rows. Not world-readable; RLS keyed on
-- auth.uid(). No explicit grant needed (new public-schema tables inherit the
-- default authenticated grant, and RLS is the gate).
--
-- Safe to run on a live DB (purely additive). The app degrades gracefully until
-- this runs: fetchNotAttendedEventIds catches 42P01 (table missing) and returns
-- an empty set, and the "No" write just fails softly.

create table if not exists public.not_attended_events (
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

alter table public.not_attended_events enable row level security;

create policy "Users can view their own not-attendance" on public.not_attended_events
  for select using (auth.uid() = user_id);
create policy "Users can mark their own not-attendance" on public.not_attended_events
  for insert with check (auth.uid() = user_id);
create policy "Users can unmark their own not-attendance" on public.not_attended_events
  for delete using (auth.uid() = user_id);

-- #217: a featured show, pinned to the top of Explore.
--
-- One boolean on events. No new table: "featured" is a property of the show,
-- and the list of featured shows is just the rows where it is true.
--
-- GRANTS: deliberately none. events.select is table-level (the "Events are
-- viewable by everyone" policy), so the new column is readable by anon and
-- authenticated the moment it exists - that is what Explore needs. UPDATE is
-- the opposite: addendum_026 revoked update on events and granted back only
-- (active) to authenticated, and Postgres does not extend a column grant to
-- columns added later. So an artist cannot feature their own show, which is
-- the point - featuring is an editorial decision. The admin panel writes it
-- through service_role, which column grants never constrain.
--


alter table public.events
  add column if not exists featured boolean not null default false;

-- Explore reads "the featured ones" out of a table that is almost entirely
-- not-featured, so a partial index stays tiny.
create index if not exists events_featured_idx
  on public.events (featured)
  where featured;

comment on column public.events.featured is
  'Editorially pinned to the top of Explore (#217). Admin-only: no column-level update grant, so only service_role writes it.';


-- ############# addendum_063_door_links.sql #############

-- #218: door-staff scan links.
--
-- A per-show bearer token that lets someone with no account and no app open
-- /door/<token> and scan tickets for that ONE show. The organiser mints it from
-- the show (artist profile sheet, /pro, /admin), WhatsApps it to the door
-- person, and can revoke it; it dies on its own the day after the show.
--
-- The token itself is never stored - only its sha256 - so a read of this table
-- cannot be turned into a working link. Lookups and check-ins made through a
-- link run in server actions with the service-role client, scoped to
-- door_links.event_id; the browser never talks to the database directly.
--
-- GRANTS: none, on purpose. This is the "service-role-only" kind of table (see
-- CLAUDE.md): a token hash is a credential, and the organiser-facing list of
-- links is read through a server action that re-checks ownership. RLS is
-- enabled with no policies as the second lock - Supabase's default privileges
-- would otherwise grant anon/authenticated full access to a new public table.
--
-- Safe to run before the code deploy: nothing reads it until #218 ships, and
-- the code degrades (hides the feature) while it is missing.

create table if not exists public.door_links (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  token_hash text not null unique,
  label text not null default '',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_used_at timestamptz,
  scan_count integer not null default 0
);

create index if not exists door_links_event_idx on public.door_links (event_id);

alter table public.door_links enable row level security;
revoke all on public.door_links from anon, authenticated;

comment on table public.door_links is
  'Per-show door-staff scan links (#218). Service-role only: token stored hashed, verified in server actions, scoped to event_id.';

-- ============================================================================
-- addendum_064_poster_wall_exports.sql
-- ============================================================================

create table if not exists public.poster_wall_exports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  show_count integer not null check (show_count >= 0),
  created_at timestamptz not null default now()
);

create index if not exists poster_wall_exports_created_at_idx
  on public.poster_wall_exports (created_at);

alter table public.poster_wall_exports enable row level security;

revoke all on public.poster_wall_exports from anon, authenticated;
grant insert (user_id, show_count) on public.poster_wall_exports to authenticated;

drop policy if exists "Users can log their own poster wall export" on public.poster_wall_exports;
create policy "Users can log their own poster wall export" on public.poster_wall_exports
  for insert to authenticated
  with check (auth.uid() = user_id);

comment on table public.poster_wall_exports is
  'One row per poster-wall image export (#228). Insert-only for the owner; read by service_role for the pseudonymous analyst CSV.';

-- ############# addendum_065_analyst_role.sql #############
-- #228: an `analyst` role for the part-time analyst.
--
-- Today the only way to reach the analytics CSVs is a full admin login, which
-- also opens users' emails, payouts and refunds. `analyst` is a profile role
-- that the app lets into exactly one place: /exports (the four pseudonymous
-- CSVs). Everywhere else - the admin panel, the organiser tools, the artist
-- toolset - treats it like a fan. Nothing in the database keys on it: no
-- policy, grant or function mentions 'analyst', so the value is inert until
-- the app code that recognises it is deployed.
--
-- There is no UI to grant it; set it by hand from the SQL editor:
--   update public.profiles set role = 'analyst' where id = '<uuid>';
--
-- Safe to run before or after the code deploy. Before: the value exists and
-- nobody holds it. After: an analyst profile reads as "neither fan nor admin"
-- until this runs, so the update above is what actually turns the role on.
--
-- Note: `alter type ... add value` must be the ONLY statement in this file.
-- Postgres refuses to let the same transaction use a value it just added, so
-- anything that referenced 'analyst' below this line would fail. Keep it bare.

alter type public.user_role add value if not exists 'analyst';

-- ============================================================================
-- addendum_066_user_activity.sql
-- ============================================================================

create table if not exists public.user_activity (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  platform text not null check (platform in ('ios', 'android', 'web')),
  last_active_at timestamptz not null default now()
);

alter table public.user_activity enable row level security;

-- Supabase's default privileges grant anon/authenticated ALL on a new public
-- table; take it away. Even if a permissive policy is added by accident later,
-- there is no table grant for it to act on.
revoke all on public.user_activity from anon, authenticated;

-- The one door that writes it. Upserts the caller's own row; a second call
-- within the same day just moves the timestamp (and the platform, if they
-- switched from the web to the app).
create or replace function public.touch_user_activity(p_platform text)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    return;
  end if;
  if p_platform not in ('ios', 'android', 'web') then
    return;
  end if;

  insert into public.user_activity (user_id, platform, last_active_at)
  values (uid, p_platform, now())
  on conflict (user_id) do update
    set platform = excluded.platform,
        last_active_at = excluded.last_active_at;
end;
$$;

revoke execute on function public.touch_user_activity(text) from public, anon;
grant execute on function public.touch_user_activity(text) to authenticated;

comment on table public.user_activity is
  'One row per user: platform (ios/android/web) and time of their most recent app open (#228). No history. Written only via touch_user_activity(); read by service_role for the pseudonymous analyst CSV.';


-- ############# addendum_067_signup_role_and_attendance_lockdown.sql #############

-- Addendum 067: close two holes found in the Nov 2026 security review.
--
-- 1. SIGNUP COULD MINT AN ADMIN. handle_new_user() (last defined in
--    addendum_025) cast raw_user_meta_data->>'role' straight to user_role. That
--    metadata is whatever the client sends to /auth/v1/signup, and the anon key
--    ships in the browser - so a signup carrying {"role":"admin"} (or "analyst",
--    since addendum_065) produced a profile with that role. requireAdmin() and
--    every "role = 'admin'" policy trust that column. addendum_024 stopped role
--    changes by UPDATE and addendum_025 capped complete_onboarding at
--    fan/artist, but the INSERT path was never capped.
--
--    Now only 'artist' is honoured from metadata; anything else is a fan. Admin
--    and analyst are granted by hand (service role), never by signing up.
--
-- 2. attended_event(p_user, p_event) WAS A PUBLIC ATTENDANCE ORACLE. It is
--    security definer (it has to read owner-only tickets/attended_events from
--    inside the fan_photos insert policy) but trusted p_user and was executable
--    by anon, so anyone could ask "was this person at this show?" for any
--    profile id. The policy only ever passes auth.uid(), so the function now
--    answers for the caller alone and anon can no longer call it.
--
-- SAFE TO RUN ON A LIVE DB, single phase: both are create-or-replace with the
-- same signature, nothing the deployed app does changes. Run on STAGING first,
-- then PROD.
--
-- AFTER RUNNING, AUDIT BOTH DATABASES - this should list only accounts you
-- recognise:
--   select id, username, role, created_at from public.profiles
--    where role in ('admin', 'analyst') order by created_at;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  meta_username text := new.raw_user_meta_data->>'username';
  meta_role text := new.raw_user_meta_data->>'role';
  meta_dob date := nullif(new.raw_user_meta_data->>'date_of_birth', '')::date;
  -- The email/password form always sends a username. An OAuth provider never
  -- does, and that absence is the only reliable signal we have here.
  is_oauth boolean := meta_username is null;
  -- Client-controlled, so an allow-list rather than a cast: 'artist' is the
  -- only role a signup may ask for, and it lands in the review queue below.
  final_role user_role := case when meta_role = 'artist' then 'artist'::user_role
                               else 'fan'::user_role end;
begin
  insert into public.profiles (
    id, username, role, date_of_birth, artist_status, onboarding_complete
  )
  values (
    new.id,
    coalesce(meta_username, public.placeholder_username(new.email)),
    final_role,
    meta_dob,
    case when final_role = 'artist' then 'pending'::artist_status else null end,
    not is_oauth
  );
  return new;
end;
$$;

create or replace function public.attended_event(p_user uuid, p_event uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select p_user = auth.uid()
     and exists (select 1 from public.events e where e.id = p_event and e.event_date < current_date)
     and (
       exists (
         select 1 from public.tickets t
         where t.user_id = p_user and t.event_id = p_event
           and t.checked_in_at is not null and t.hidden_at is null
       )
       or exists (
         select 1 from public.attended_events a
         where a.user_id = p_user and a.event_id = p_event
       )
     );
$$;

revoke execute on function public.attended_event(uuid, uuid) from public, anon;
grant execute on function public.attended_event(uuid, uuid) to authenticated;


-- ############# addendum_068_discounts_not_public.sql #############

-- Addendum 068: promo codes are no longer readable from the browser.
--
-- schema.sql gave discounts the policy "Active discounts are viewable by
-- everyone" (using (active = true)) and it was never replaced. With the anon key
-- that is GET /rest/v1/discounts?select=code,value,... - every live code,
-- including 100%-off and comp codes, plus the admin's profile id in created_by.
-- The same "row policy on a table with something private in it" mistake as the
-- two before it (see CLAUDE.md, "RLS is row-level").
--
-- Nothing in the browser needs the table: a code is only ever checked by a
-- server action, which now looks it up with the service role
-- (validateDiscountCode callers in src/app/(app)/checkout-actions.ts).
--
-- THIS IS THE REVOKING HALF OF A TWO-PHASE CHANGE. Run it only AFTER the code
-- that reads discounts via the service role is deployed - against older code it
-- makes every promo code read as "not valid". There is no additive SQL phase;
-- phase one is the deploy itself. STAGING first, then PROD.
--
-- Verify from outside afterwards (should print [] or a permission error):
--   curl -s "$URL/rest/v1/discounts?select=code" -H "apikey: $ANON_KEY"

-- The name is the one schema.sql created; no addendum has renamed it.
drop policy if exists "Active discounts are viewable by everyone" on public.discounts;

revoke all on public.discounts from anon, authenticated;


-- ############# addendum_069_admin_hidden_shows.sql #############

-- Addendum 069: a show MadGigz took down stays down (#229, item 4).
--
-- events.active is the one column an organiser may update on their own show
-- (addendum_026: grant update (active)), so they can hide and re-show it. But
-- an admin hiding a show, and cancelEvent, write the SAME column - so an
-- organiser could simply flip it back: re-list a show an admin removed, or put
-- a cancelled show (every ticket already refunded) back on sale.
--
-- This records WHO hid it and enforces it in the database, because the artist
-- toggle is a direct browser update that no server action sees:
--   * events.admin_hidden - true while an admin has hidden the show.
--   * a trigger that refuses active false -> true on a cancelled or
--     admin-hidden show unless the caller is an admin or the service role.
--
-- SAFE ON A LIVE DB - additive (one column, one trigger). No two-phase split:
-- nothing is revoked. Code that reads admin_hidden already tolerates the column
-- being absent, so order against the deploy doesn't matter.
--
-- CLASSIFICATION of admin_hidden: public. It says nothing the show being
-- invisible doesn't already say. Organisers get no update grant on it (update
-- on events is column-granted), so only the trigger and the service role write it.
--
-- Existing hidden shows are NOT backfilled: there is no record of who hid them,
-- so they default to organiser-hidden. To lock one, hide it again from /admin.
--
-- Run order: STAGING first, then PROD.
-- Verify: as an artist, hide your own show and re-show it (works); hide a show
-- from /admin/events, then try to re-show it as the artist (refused).

alter table public.events
  add column if not exists admin_hidden boolean not null default false;

comment on column public.events.admin_hidden is
  'True while an admin has hidden the show. Blocks the organiser re-activating it (addendum_069).';

create or replace function public.guard_event_reactivation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := auth.uid();
  caller_is_admin boolean := false;
begin
  -- The service role (server actions, cron, webhooks) has no auth.uid() and is
  -- trusted; those paths set admin_hidden themselves.
  if caller is null then
    return new;
  end if;

  select exists (
    select 1 from public.profiles p where p.id = caller and p.role = 'admin'
  ) into caller_is_admin;

  if caller_is_admin then
    -- An admin managing a show from the app (#157): their hide locks it, their
    -- re-show unlocks it.
    if old.active is distinct from new.active then
      new.admin_hidden := not coalesce(new.active, true);
    end if;
    return new;
  end if;

  -- Everyone else may never touch the flag, whatever their grants say.
  new.admin_hidden := old.admin_hidden;

  if coalesce(old.active, true) = false and coalesce(new.active, true) = true then
    if old.cancelled then
      raise exception 'This show was cancelled and cannot be re-listed.'
        using errcode = '42501';
    end if;
    if old.admin_hidden then
      raise exception 'This show was hidden by MadGigz and cannot be re-listed.'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

revoke execute on function public.guard_event_reactivation() from public, anon, authenticated;

drop trigger if exists events_guard_reactivation on public.events;
create trigger events_guard_reactivation
  before update on public.events
  for each row
  execute function public.guard_event_reactivation();


-- ############# addendum_070_abuse_limits.sql #############

-- Addendum 070: three abuse limits (#229, items 6, 7, 9 and 13).
--
-- 1. CHECKOUT HOLDS. createCheckout reserves seats before the fan pays and the
--    Stripe session holds them for 30 minutes. Nothing recorded who held what,
--    so one account could open checkouts without limit and make a show look
--    sold out without paying. checkout_holds records each open hold; the app
--    caps them per account, and replaces a fan's earlier unpaid checkout for
--    the same show instead of stacking a second one.
--    The same row makes releasing a seat idempotent (item 9): release deletes
--    the row and gives the seats back in ONE transaction, so a duplicate
--    webhook delivery finds no row and releases nothing.
--
-- 2. STREAM UPLOAD QUOTA. Any signed-in account could mint Cloudflare Stream
--    upload URLs without limit, each reserving up to 10 minutes of video.
--    stream_upload_mints logs each mint; claim_stream_upload refuses past the cap.
--
-- 3. EVENT-MEDIA BUCKET. No size or type limit, and the select policy let anyone
--    LIST every object, including fan photos awaiting approval. Adds a 50 MB
--    limit and an image/video allow-list (no SVG: it can carry script), and
--    narrows listing to your own files.
--
-- SAFE ON A LIVE DB, single phase.
--   * Parts 1 and 2 are additive. The code tolerates the tables and functions
--     being absent and behaves as before until this runs.
--   * Part 3 removes access (anyone-can-list), which would normally need the
--     two-phase split. It doesn't here: nothing deployed lists the bucket or
--     reads storage.objects with a user session except to delete its own file,
--     which the replacement policy still allows. PUBLIC URLS ARE UNAFFECTED - a
--     public bucket serves objects without consulting the select policy.
--
-- CLASSIFICATION: both new tables are service-role-only. RLS is on with no
-- policies and every grant is revoked; only server actions and the webhook
-- touch them.
--
-- Run order: STAGING first, then PROD.
-- Verify:
--   * start a checkout on a show, go back, start it again: one row in
--     checkout_holds for you, and events.sold rose by the quantity once, not twice.
--   * anon `GET /storage/v1/object/list/event-media` returns no objects.
--   * an existing poster URL still loads.

-- ============ 1. CHECKOUT HOLDS ============

create table if not exists public.checkout_holds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  -- A deleted tier falls back to releasing against the event (below).
  tier_id uuid references public.event_tiers(id) on delete set null,
  quantity integer not null check (quantity > 0),
  -- Null for the moment between reserving and Stripe answering.
  stripe_session_id text unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists checkout_holds_user_open_idx
  on public.checkout_holds (user_id, expires_at);

alter table public.checkout_holds enable row level security;
revoke all on public.checkout_holds from anon, authenticated;

-- Records a hold, unless the account already has p_max_open live ones. Returns
-- the hold id, or null when the cap is reached. The advisory lock serialises
-- one account's checkouts, so parallel requests can't each pass the count.
create or replace function public.open_checkout_hold(
  p_user_id uuid,
  p_event_id uuid,
  p_tier_id uuid,
  p_quantity integer,
  p_ttl_seconds integer,
  p_max_open integer
)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  v_open integer;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select count(*) into v_open
    from public.checkout_holds
   where user_id = p_user_id and expires_at > now();
  if v_open >= p_max_open then
    return null;
  end if;

  insert into public.checkout_holds (user_id, event_id, tier_id, quantity, expires_at)
  values (p_user_id, p_event_id, p_tier_id, p_quantity, now() + make_interval(secs => p_ttl_seconds))
  returning id into v_id;
  return v_id;
end;
$$;

-- Gives a hold's seats back exactly once. True if this call released them,
-- false if the hold was already gone (released earlier, or paid for).
create or replace function public.release_checkout_hold(p_hold_id uuid)
returns boolean
language plpgsql
security definer set search_path = public
as $$
declare
  v_hold public.checkout_holds%rowtype;
begin
  delete from public.checkout_holds where id = p_hold_id returning * into v_hold;
  if not found then
    return false;
  end if;

  if v_hold.tier_id is not null then
    perform public.release_tier_capacity(v_hold.tier_id, v_hold.quantity);
  else
    perform public.release_event_capacity(v_hold.event_id, v_hold.quantity);
  end if;
  return true;
end;
$$;

revoke all on function public.open_checkout_hold(uuid, uuid, uuid, integer, integer, integer)
  from public, anon, authenticated;
revoke all on function public.release_checkout_hold(uuid) from public, anon, authenticated;
grant execute on function public.open_checkout_hold(uuid, uuid, uuid, integer, integer, integer)
  to service_role;
grant execute on function public.release_checkout_hold(uuid) to service_role;

-- ============ 2. STREAM UPLOAD QUOTA ============

create table if not exists public.stream_upload_mints (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists stream_upload_mints_user_idx
  on public.stream_upload_mints (user_id, created_at);

alter table public.stream_upload_mints enable row level security;
revoke all on public.stream_upload_mints from anon, authenticated;

-- True and logs the mint if the account is under p_max in the window; false
-- otherwise. Also clears that account's rows from before the window, so the
-- table stays the size of recent activity.
create or replace function public.claim_stream_upload(
  p_user_id uuid,
  p_max integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer set search_path = public
as $$
declare
  v_since timestamptz := now() - make_interval(secs => p_window_seconds);
  v_used integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('stream:' || p_user_id::text, 0));

  delete from public.stream_upload_mints where user_id = p_user_id and created_at < v_since;

  select count(*) into v_used from public.stream_upload_mints where user_id = p_user_id;
  if v_used >= p_max then
    return false;
  end if;

  insert into public.stream_upload_mints (user_id) values (p_user_id);
  return true;
end;
$$;

revoke all on function public.claim_stream_upload(uuid, integer, integer)
  from public, anon, authenticated;
grant execute on function public.claim_stream_upload(uuid, integer, integer) to service_role;

-- ============ 3. EVENT-MEDIA BUCKET ============

-- 50 MB matches the ceiling the upload forms already state. Reel video goes to
-- Cloudflare Stream; this bucket only takes video as a fallback and for admin
-- announcements. The limits apply to service-role uploads too.
update storage.buckets
   set file_size_limit = 52428800,
       allowed_mime_types = array[
         'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
         'image/heic', 'image/heif',
         'video/mp4', 'video/quicktime', 'video/webm'
       ]
 where id = 'event-media';

-- Current name, from schema.sql; no later addendum renamed it.
drop policy if exists "Event media is publicly accessible" on storage.objects;

-- Deleting your own upload (addendum_004) needs to see the row first.
drop policy if exists "Owners can see their own event media" on storage.objects;
create policy "Owners can see their own event media" on storage.objects
  for select to authenticated
  using (bucket_id = 'event-media' and auth.uid() = owner);

-- ############# addendum_071_scheduled_shows.sql #############

-- Addendum 071: schedule a gig post - build the show now, publish it at a set
-- time (#204).
--
-- A scheduled show is an ordinary events row that is inserted HIDDEN
-- (active = false) with a `publish_at` timestamp. Every fan surface already
-- filters on active (Explore, the feed, the public /e/ page, the sitemap, the
-- follower-notification trigger), so nothing new has to learn to hide it. At
-- publish_at a pg_cron job inside the database flips active to true, and the
-- existing events_notify_followers trigger (addendum_022/053) fires on that
-- false -> true transition exactly as it does when an organiser un-hides a show
-- - so "notify followers at publish time" costs nothing extra.
--
-- Invariant: publish_at IS NOT NULL  <=>  the show is scheduled and pending.
-- The moment a show goes live - by the cron job, or by the organiser pressing
-- "Publish now" (the same active toggle they already have) - the trigger below
-- clears publish_at. That is what stops the job re-publishing a show the
-- organiser later hides by hand: once published, there is no pending time to
-- match.
--
-- Why pg_cron and not a Vercel cron: the app's Vercel cron runs once a day
-- (vercel.json), which is useless for "go live at 20:00". pg_cron runs every
-- minute, inside the DB, as the postgres role (bypasses RLS), with no worker to
-- keep alive. If the job is ever late, the failure mode is "published late",
-- never "leaked early".
--
-- CLASSIFICATION of publish_at: public. A pending show is already invisible by
-- active = false (same exposure as an organiser-hidden show today); once live
-- the column is null. Organisers get INSERT on it (the artist Add Show form is
-- a browser insert) but no UPDATE grant: the only way out of "scheduled" is the
-- active toggle, which the trigger turns into publish_at = null.
--
-- REQUIRES addendum_069 (events.admin_hidden). SAFE ON A LIVE DB - additive:
-- one nullable column, two column grants, one trigger, one function, one cron
-- job. Nothing is revoked. Code degrades until this runs: a plain (unscheduled)
-- show never sends the column; a scheduled one reports "run addendum_071".
--
-- Run order: enable pg_cron in the dashboard (see section 4), then STAGING
-- first, then PROD. Every statement is re-runnable.
-- Verify: (1) as an artist, add a show scheduled 3 minutes out -> it shows on
-- your profile as "Scheduled", not in Explore; (2) wait -> it appears in
-- Explore and a follower gets the "new show" notification; (3)
--   select jobname, schedule, active from cron.job;
-- lists publish-scheduled-shows; (4) select * from cron.job_run_details order
-- by start_time desc limit 5; shows it running clean.

-- ============ 1. The column ============

alter table public.events
  add column if not exists publish_at timestamptz;

comment on column public.events.publish_at is
  'When a scheduled show goes live (#204). Non-null = scheduled and still pending; cleared by apply_show_schedule() the moment it publishes (addendum_071).';

-- The artist form inserts straight from the browser (column-granted since
-- addendum_026), so it needs these two to create a show hidden-with-a-time.
-- Inserting active = false is harmless: it is the same hidden show the update
-- grant on `active` already lets them make a moment later.
grant insert (active, publish_at) on public.events to authenticated;

-- ============ 2. Keep publish_at and active consistent ============

-- BEFORE INSERT OR UPDATE. Fires before events_guard_reactivation (069) by
-- name order, and only ever touches publish_at/active in the directions below:
--   * a row arriving with a future publish_at is forced hidden, whatever the
--     client said - the schedule is honoured even if a form forgets active;
--   * a publish_at already in the past means "publish now": nulled, left live;
--   * active going false -> true (cron, or an organiser's "Publish now")
--     clears publish_at, so a later manual hide is a plain hide.
create or replace function public.apply_show_schedule()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.publish_at is not null then
      if new.publish_at > now() then
        new.active := false;
      else
        new.publish_at := null;
      end if;
    end if;
    return new;
  end if;

  -- UPDATE
  if new.publish_at is distinct from old.publish_at and new.publish_at is not null then
    if new.publish_at > now() then
      new.active := false;
    else
      new.publish_at := null;
      new.active := true;
    end if;
    return new;
  end if;

  if coalesce(old.active, true) = false and coalesce(new.active, true) = true then
    new.publish_at := null;
  end if;

  return new;
end;
$$;

revoke execute on function public.apply_show_schedule() from public, anon, authenticated;

drop trigger if exists events_apply_schedule on public.events;
create trigger events_apply_schedule
  before insert or update on public.events
  for each row
  execute function public.apply_show_schedule();

-- ============ 3. The publish job ============

-- Flips every due show live. The update runs the two triggers above: ours
-- clears publish_at, 069's guard passes (no auth.uid() for a cron/service
-- caller), and events_notify_followers sends the "new show" notification to
-- followers. A cancelled or MadGigz-hidden show never publishes; its stale
-- publish_at is cleared so it stops matching.
create or replace function public.publish_due_shows()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  published integer;
begin
  update public.events
     set publish_at = null
   where publish_at is not null
     and publish_at <= now()
     and (cancelled or admin_hidden);

  with flipped as (
    update public.events
       set active = true
     where publish_at is not null
       and publish_at <= now()
       and active = false
       and not cancelled
       and not admin_hidden
    returning id
  )
  select count(*) into published from flipped;

  return published;
end;
$$;

revoke execute on function public.publish_due_shows() from public, anon, authenticated;
grant execute on function public.publish_due_shows() to service_role;

-- ============ 4. Run it every minute ============

-- pg_cron must be enabled FROM THE DASHBOARD first: Integrations -> Cron ->
-- Enable (or Database -> Extensions -> pg_cron). NOT from here: `create
-- extension pg_cron` run in the SQL editor makes `postgres` the extension's
-- owner, and Supabase's own post-create hook then fails with
-- "2BP01: dependent privileges exist" trying to revoke from that owner (seen
-- on staging, 20 Nov 2026). The dashboard creates it as supabase_admin, which
-- is what the hook expects. This block refuses to continue until that's done.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'pg_cron is not enabled. Supabase dashboard -> Integrations -> Cron -> Enable, then re-run this file (it is safe to re-run).';
  end if;
end
$$;

-- Re-runnable: drop the job if it is already there, then schedule it.
-- (cron.unschedule errors on an unknown name, hence the where.)
select cron.unschedule(jobid) from cron.job where jobname = 'publish-scheduled-shows';
select cron.schedule('publish-scheduled-shows', '* * * * *', $$select public.publish_due_shows()$$);


-- ============ addendum_072_guest_checkout ============
-- ============ 1. Which shows allow it ============

alter table public.events
  add column if not exists guest_checkout boolean not null default false;

comment on column public.events.guest_checkout is
  'Admin-only: fans may buy with just an email, no account first (#234). Paid shows only; the code refuses a €0 guest order.';

-- ============ 2. Which profiles started life as a guest purchase ============

alter table public.profiles
  add column if not exists guest_checkout_at timestamptz;

comment on column public.profiles.guest_checkout_at is
  'Set when the account was created by a guest checkout (#234). onboarding_complete flips true once the person claims it. Service-role only.';


-- ############# addendum_073_event_slugs.sql #############
-- Addendum 073: a URL slug per show, for pretty share links (#236).
--
-- Share links were https://<host>/e/<uuid>. The new shape is
--   https://madgigz.app/event/2026/11/28/weyvir-sala-x
-- The date part comes from event_date at request time; only the slug is stored.
-- It is generated ONCE, at insert, from the title - and then never changes, so
-- a link that has been pasted into WhatsApp keeps working even if the organiser
-- later corrects the title. If the DATE changes, the page redirects from the old
-- date to the new one (the app resolves by slug alone and compares the date).
--
-- Classification: PUBLIC. events keeps a table-level select grant (addendum_026
-- only narrowed insert/update), so no column grant is needed. Deliberately NOT
-- in the insert grant either: the browser never sends a slug, the trigger
-- assigns it, and a client-chosen slug would be a vanity/squatting surface.
--
-- SAFE ON A LIVE DB - purely additive. The app ships first and falls back to
-- /e/<id> links while the column is missing; run this on staging, then prod.
-- Re-runnable.

-- ============ 1. The slugifier ============

-- Lower-case, strip the accents Spanish titles actually carry, collapse every
-- other run of characters to a single hyphen, cap at 60 chars. Deterministic and
-- dependency-free on purpose (no unaccent extension to enable per project).
create or replace function public.slugify(input text)
returns text
language sql
immutable
as $$
  select coalesce(
    nullif(
      trim(both '-' from
        left(
          trim(both '-' from
            regexp_replace(
              translate(
                lower(coalesce(input, '')),
                'áàâäãåéèêëíìîïóòôöõúùûüñçýÿ',
                'aaaaaaeeeeiiiiooooouuuuncyy'
              ),
              '[^a-z0-9]+', '-', 'g'
            )
          ),
          60
        )
      ),
      ''
    ),
    'show'
  )
$$;

revoke execute on function public.slugify(text) from public, anon, authenticated;

-- ============ 2. The column ============

alter table public.events
  add column if not exists slug text;

comment on column public.events.slug is
  'URL slug for /event/yyyy/mm/dd/<slug> share links (#236). Set once by events_set_slug at insert, from the title; never rewritten. Unique.';

create unique index if not exists events_slug_key on public.events (slug) where slug is not null;

-- ============ 3. Assign it at insert ============

-- BEFORE INSERT only. A duplicate title (the same act at the same venue twice,
-- or a residency) gets -2, -3, ... appended; the unique index is the backstop if
-- two inserts race. Fires alphabetically after events_apply_schedule (071) and
-- touches nothing but slug.
create or replace function public.set_event_slug()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base text;
  candidate text;
  n integer := 2;
begin
  if new.slug is not null and new.slug <> '' then
    return new;
  end if;
  base := public.slugify(new.title);
  candidate := base;
  while exists (select 1 from public.events where slug = candidate and id <> new.id) loop
    candidate := base || '-' || n;
    n := n + 1;
  end loop;
  new.slug := candidate;
  return new;
end;
$$;

revoke execute on function public.set_event_slug() from public, anon, authenticated;

drop trigger if exists events_set_slug on public.events;
create trigger events_set_slug
  before insert on public.events
  for each row
  execute function public.set_event_slug();

-- ============ 4. Backfill every existing show ============

-- Oldest first, so the un-suffixed slug goes to the show that was created
-- first - the one most likely to have links already in circulation... none of
-- which carry a slug yet, so this is purely about tidiness. Row by row because
-- each assignment must see the ones before it.
do $$
declare
  r record;
  base text;
  candidate text;
  n integer;
begin
  for r in select id, title from public.events where slug is null order by created_at, id loop
    base := public.slugify(r.title);
    candidate := base;
    n := 2;
    while exists (select 1 from public.events where slug = candidate and id <> r.id) loop
      candidate := base || '-' || n;
      n := n + 1;
    end loop;
    update public.events set slug = candidate where id = r.id;
  end loop;
end
$$;


-- ############# addendum_074_memory_nudge.sql #############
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


-- ############# addendum_075_fan_photo_media_url.sql #############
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


-- ############# addendum_076_push_notifications.sql #############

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

-- ############# addendum_077_ticket_buyer_name.sql #############
-- Addendum 077: the name a guest gives at checkout (#240)
--
-- A guest order (#234) took only an email, so the door's guest list showed
-- "marta.g92" and nobody could find Marta. The checkout now asks for a name.
--
-- Private, by Vir's decision (15 Dec 2026): it lives on the ticket, never on
-- the profile. The existing row policies on tickets already allow exactly the
-- right readers: the holder, the show's organiser (artist or pro account), an
-- admin for MadGigz's own shows, and the service role (door links, /admin).
-- No new policy and no new grant: addendum_026 left browsers able to update
-- checked_in_at only, so nobody can edit a name from the API.
--
-- Additive, safe on a live database. Run on staging, then prod. Until it runs,
-- a guest can still buy; the name is not stored and the door list shows the
-- username, as before.

alter table public.tickets
  add column if not exists buyer_name text;

alter table public.tickets drop constraint if exists tickets_buyer_name_length;
alter table public.tickets
  add constraint tickets_buyer_name_length
  check (buyer_name is null or char_length(buyer_name) between 1 and 80);

comment on column public.tickets.buyer_name is
  'Name typed at guest checkout (#240). For the door list and /admin only; never copy it to a public field. Cleared when the ticket changes hands.';

-- A ticket passed to a friend must not carry the first buyer's name: it would
-- be wrong at the door, and would show that name to the new holder.
create or replace function public.clear_ticket_buyer_name()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.buyer_name := null;
  return new;
end;
$$;

revoke execute on function public.clear_ticket_buyer_name() from public, anon, authenticated;

drop trigger if exists tickets_clear_buyer_name on public.tickets;
create trigger tickets_clear_buyer_name
  before update of user_id on public.tickets
  for each row
  when (old.user_id is distinct from new.user_id)
  execute function public.clear_ticket_buyer_name();

-- PostgREST caches the schema; without this the new column can read as missing
-- for a little while.
notify pgrst, 'reload schema';


-- ############# addendum_078_scrub_deleted_logins.sql #############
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
