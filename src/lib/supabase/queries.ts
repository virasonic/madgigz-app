import type { SupabaseClient } from "@supabase/supabase-js";
import { ARTIST_CAPABLE_ROLES } from "@/lib/roles";
import { fetchProAccount, type ProAccountType } from "@/lib/pro";
import type { TaggedArtist } from "@/lib/lineup-links";
import type { GuestEntry } from "@/lib/guest-list";
import { buyerNameMissing } from "@/lib/buyer-name";
import {
  EMPTY_PREFERENCES,
  type CapacityBucket,
  type FanPreferences,
  type TimeBucket,
} from "@/lib/fan-preferences";
import {
  ContentPost,
  ContentPostRow,
  Discount,
  DiscountRow,
  EventItem,
  EventRow,
  mapContentPost,
  mapDiscount,
  mapEvent,
  mapProfile,
  mapPublicArtistProfile,
  mapTicket,
  AppUser,
  ProfileRow,
  PublicArtistProfile,
  PublicArtistProfileRow,
  Genre,
  Venue,
  VenueRow,
  mapVenue,
  Ticket,
  TicketRow,
  Role,
} from "@/lib/types";

export async function fetchCurrentUser(supabase: SupabaseClient): Promise<AppUser | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // The pro lookup rides alongside rather than after: it's a primary-key read on
  // a table addendum_051 lets you see exactly one row of (your own), and it
  // returns null - never throws - on a database where the addendum hasn't run.
  const [{ data }, pro] = await Promise.all([
    supabase
      .from("profiles")
      .select(
        "id, username, role, follower_count, artist_name, artist_bio, artist_photo_url, instagram, tiktok, twitter, spotify, youtube, artist_status, evidence_submitted, stripe_account_connected, stripe_payouts_ready"
      )
      .eq("id", user.id)
      .single(),
    fetchProAccount(supabase, user.id),
  ]);

  if (!data) return null;
  // A deactivated pro account is not an organiser any more, so it's dropped
  // here rather than checked at each of the half-dozen places that ask.
  return mapProfile(
    data as ProfileRow,
    user.email ?? "",
    pro?.active ? { type: pro.type, displayName: pro.displayName } : null
  );
}

// The fan-facing "who am I buying from" page. Only returns approved artists -
// a pending/rejected application or a plain fan account isn't a public page,
// so both come back as null rather than leaking status/role to a browsing fan.
export async function fetchArtistProfile(
  supabase: SupabaseClient,
  artistId: string
): Promise<PublicArtistProfile | null> {
  // Read the row first, then decide whether it is publicly visible - the two
  // kinds of public page have different tests and PostgREST can't express the
  // OR of them cleanly. Nothing sensitive is in this select, so the extra row
  // that comes back for a plain fan is discarded a line later.
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "id, username, follower_count, artist_name, artist_bio, artist_photo_url, instagram, tiktok, twitter, spotify, youtube, role, artist_status, pro_type"
    )
    .eq("id", artistId)
    .maybeSingle();

  // 42703 = pro_type missing (addendum_053 not run). Fall back to the artist-
  // only query rather than losing every public page at once.
  if (error?.code === "42703" || error?.code === "PGRST204") {
    const { data: legacy } = await supabase
      .from("profiles")
      .select(
        "id, username, follower_count, artist_name, artist_bio, artist_photo_url, instagram, tiktok, twitter, spotify, youtube, role, artist_status"
      )
      .eq("id", artistId)
      .in("role", ARTIST_CAPABLE_ROLES)
      .eq("artist_status", "approved")
      .maybeSingle();
    return legacy ? mapPublicArtistProfile(legacy as PublicArtistProfileRow) : null;
  }

  if (!data) return null;
  const row = data as PublicArtistProfileRow & { role: Role; artist_status: string | null };
  if (!isPubliclyVisible(row)) return null;
  return mapPublicArtistProfile(row);
}

// A profile is reachable in the URL by either its username (the pretty,
// shareable /profile/weyvir form) or its raw id (the permanent form a username
// change can never break, and what most in-app links still hold). Usernames are
// [A-Za-z0-9._-]{3,30}, so they can never look like a full 36-char UUID — the
// two shapes never collide — and the case-insensitive unique index
// (addendum_011) guarantees at most one match.
const PROFILE_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolveProfileHandle(
  supabase: SupabaseClient,
  handle: string
): Promise<{ id: string; username: string } | null> {
  if (PROFILE_ID_RE.test(handle)) {
    const { data } = await supabase
      .from("profiles")
      .select("id, username")
      .eq("id", handle)
      .maybeSingle();
    return data ? { id: data.id as string, username: data.username as string } : null;
  }

  // ilike is case-insensitive but treats _ and % as wildcards, and a username
  // can contain _, so escape those (and \ defensively) then verify the match
  // exactly — "we_vir" must never resolve to "weyvir".
  const escaped = handle.replace(/[\\%_]/g, (c) => `\\${c}`);
  const { data } = await supabase
    .from("profiles")
    .select("id, username")
    .ilike("username", escaped)
    .maybeSingle();
  if (!data) return null;
  const username = data.username as string;
  if (username.toLowerCase() !== handle.toLowerCase()) return null;
  return { id: data.id as string, username };
}

/**
 * The public identity behind a profile id, for a "presented by" credit on a
 * show (#88). Deliberately tiny and tolerant: it returns null rather than
 * throwing on a database without addendum_053, and null for an account with no
 * public page, so a caller can render the credit only when there's somewhere
 * for it to link.
 */
export async function fetchPublicOrganiser(
  supabase: SupabaseClient,
  profileId: string | null
): Promise<{ id: string; name: string; proType: ProAccountType | null } | null> {
  if (!profileId) return null;
  const { data, error } = await supabase
    .from("profiles")
    .select("id, username, artist_name, pro_type")
    .eq("id", profileId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { id: string; username: string; artist_name: string | null; pro_type?: ProAccountType | null };
  if (!row.pro_type) return null;
  return { id: row.id, name: row.artist_name ?? row.username, proType: row.pro_type };
}

// Who gets a public profile page. An approved act, or an active promoter/venue
// (#88) - promoters build a reputation too, so they need a page to build it on.
// A pending or rejected artist gets neither, exactly as before: a search hit
// that 404s on tap is worse than no hit.
function isPubliclyVisible(row: {
  role: Role;
  artist_status: string | null;
  pro_type?: ProAccountType | null;
}): boolean {
  if (row.pro_type) return true;
  return ARTIST_CAPABLE_ROLES.includes(row.role) && row.artist_status === "approved";
}

// Madrid-only for now. The city column exists so opening a second city later
// is a filter change here rather than a migration.
export async function fetchVenues(
  supabase: SupabaseClient,
  options: { includeInactive?: boolean } = {}
): Promise<Venue[]> {
  let query = supabase.from("venues").select("*").order("name");
  if (!options.includeInactive) query = query.eq("active", true);
  const { data } = await query;
  return ((data as VenueRow[]) ?? []).map(mapVenue);
}

export async function fetchGenres(supabase: SupabaseClient): Promise<Genre[]> {
  const { data } = await supabase
    .from("genres")
    .select("id, name")
    .order("sort_order")
    .order("name");
  return (data as Genre[]) ?? [];
}

export async function fetchEventGenreIds(
  supabase: SupabaseClient,
  eventId: string
): Promise<string[]> {
  const { data } = await supabase
    .from("event_genres")
    .select("genre_id")
    .eq("event_id", eventId);
  return (data ?? []).map((row) => row.genre_id as string);
}

// Genre names for a single event. fetchGenresByEvent below is the bulk version
// Explore uses; pulling the whole join table to render one public page would be
// the wrong trade.
export async function fetchEventGenreNames(
  supabase: SupabaseClient,
  eventId: string
): Promise<string[]> {
  const { data } = await supabase
    .from("event_genres")
    .select("genres(name)")
    .eq("event_id", eventId);
  return ((data ?? []) as unknown as { genres: { name: string } | null }[])
    .map((row) => row.genres?.name)
    .filter((name): name is string => Boolean(name));
}

// Genres for many events at once - Explore needs them for every card, and one
// query beats one per event.
export async function fetchGenresByEvent(
  supabase: SupabaseClient
): Promise<Record<string, string[]>> {
  const { data } = await supabase.from("event_genres").select("event_id, genres(name)");
  const byEvent: Record<string, string[]> = {};
  ((data ?? []) as unknown as { event_id: string; genres: { name: string } | null }[]).forEach(
    (row) => {
      if (!row.genres) return;
      byEvent[row.event_id] = [...(byEvent[row.event_id] ?? []), row.genres.name];
    }
  );
  return byEvent;
}

// Genre ids per event (the id form of fetchGenresByEvent), for the #170 Explore
// preference boost - the fan's saved genre ids are matched against these.
export async function fetchGenreIdsByEvent(
  supabase: SupabaseClient
): Promise<Record<string, string[]>> {
  const { data } = await supabase.from("event_genres").select("event_id, genre_id");
  const byEvent: Record<string, string[]> = {};
  ((data ?? []) as { event_id: string; genre_id: string }[]).forEach((row) => {
    byEvent[row.event_id] = [...(byEvent[row.event_id] ?? []), row.genre_id];
  });
  return byEvent;
}

// A fan's discovery preferences (#170). Owner-scoped by RLS. Degrades gracefully
// before addendum_048 runs: a missing table (42P01) or no row both return empty
// preferences, so Explore simply doesn't boost rather than throwing.
export async function fetchFanPreferences(
  supabase: SupabaseClient,
  userId: string
): Promise<FanPreferences> {
  const { data, error } = await supabase
    .from("fan_preferences")
    .select("genre_ids, weekdays, time_buckets, capacity_buckets")
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return EMPTY_PREFERENCES;
  return {
    genreIds: (data.genre_ids as string[] | null) ?? [],
    weekdays: (data.weekdays as number[] | null) ?? [],
    timeBuckets: (data.time_buckets as TimeBucket[] | null) ?? [],
    capacityBuckets: (data.capacity_buckets as CapacityBucket[] | null) ?? [],
  };
}

// Only approved artists, matching what the public profile page will actually
// serve - a search hit on a pending or rejected artist would 404 on tap.
export async function fetchApprovedArtists(
  supabase: SupabaseClient
): Promise<PublicArtistProfile[]> {
  const { data } = await supabase
    .from("profiles")
    .select(
      "id, username, follower_count, artist_name, artist_bio, artist_photo_url, instagram, tiktok, twitter, spotify, youtube, role, artist_status"
    )
    .in("role", ARTIST_CAPABLE_ROLES)
    .eq("artist_status", "approved")
    .order("artist_name");

  return ((data as PublicArtistProfileRow[]) ?? []).map(mapPublicArtistProfile);
}

// Promoters and venues, for Explore search (#88 / addendum_053). They aren't in
// fetchApprovedArtists - a pro is a role='fan' row - so search couldn't find
// them. pro_type is the granted public mirror of an ACTIVE pro account (null for
// a deactivated one, which correctly drops out here), and a pro's public display
// name is written to profiles.artist_name by admin/pro/actions. Returns [] on a
// database without addendum_053 (the .not filter 42703s) so search still works
// in the deploy→migration gap. Same PublicArtistProfile shape as artists, with
// proType set, so the search results reuse the artist card.
export async function fetchPublicProAccounts(
  supabase: SupabaseClient
): Promise<PublicArtistProfile[]> {
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "id, username, follower_count, artist_name, artist_bio, artist_photo_url, instagram, tiktok, twitter, spotify, youtube, pro_type"
    )
    .not("pro_type", "is", null)
    .order("artist_name");
  if (error) return [];
  return ((data as PublicArtistProfileRow[]) ?? []).map(mapPublicArtistProfile);
}

// The people an organiser can TAG on a show so they get posting rights on it:
// approved artists AND promoter/venue accounts (#88). Promoters present shows
// but aren't on the printed line-up, so tagging is how they get to post about
// the night (the content_posts RLS already lets a tagged profile post). Both
// come back as PublicArtistProfile; merged and de-duped by id (a pro account
// could, in theory, also be an approved artist).
export async function fetchTaggablePeople(
  supabase: SupabaseClient
): Promise<PublicArtistProfile[]> {
  const [artists, pros] = await Promise.all([
    fetchApprovedArtists(supabase),
    fetchPublicProAccounts(supabase),
  ]);
  const byId = new Map(artists.map((a) => [a.id, a]));
  for (const p of pros) if (!byId.has(p.id)) byId.set(p.id, p);
  return [...byId.values()];
}

// Which of these artists the current user follows. One query for the whole
// list rather than one per card - Explore renders every approved artist.
export async function fetchFollowedArtistIds(
  supabase: SupabaseClient,
  userId: string
): Promise<string[]> {
  const { data, error } = await supabase
    .from("follows")
    .select("artist_id")
    .eq("follower_id", userId);

  // 42P01 = table missing, i.e. addendum_021 hasn't been run yet. Following
  // simply does nothing until it lands, rather than breaking the page.
  if (error?.code === "42P01") return [];
  return (data ?? []).map((row) => row.artist_id as string);
}

// Every event connected to an artist the user follows - shows they own, and
// shows they're only tagged on. The tag half matters: a MadGigz house show has
// no artist_id at all, so ranking on ownership alone would ignore exactly the
// shows the admin panel creates.
export async function fetchFollowedEventIds(
  supabase: SupabaseClient,
  userId: string
): Promise<Set<string>> {
  const followed = await fetchFollowedArtistIds(supabase, userId);
  if (followed.length === 0) return new Set();

  const [{ data: owned }, { data: tagged }] = await Promise.all([
    supabase.from("events").select("id").in("artist_id", followed),
    supabase.from("event_artists").select("event_id").in("profile_id", followed),
  ]);

  return new Set([
    ...(owned ?? []).map((row) => row.id as string),
    ...(tagged ?? []).map((row) => row.event_id as string),
  ]);
}

export async function fetchEvents(
  supabase: SupabaseClient,
  options: { activeOnly?: boolean; city?: string; upcomingOnly?: boolean } = {}
): Promise<EventItem[]> {
  // The venue embed carries the address through to the ticket and the public
  // page, where it becomes a maps link. One join beats a lookup per event.
  let query = supabase.from("events").select("*, venues(address)").order("event_date");
  if (options.activeOnly) query = query.eq("active", true);
  // #141: Explore is discovery of what's *still to come*, so drop past shows.
  // Date-only compare in UTC (event_date is a plain date), same "today" the
  // profile/ticket splits use; >= keeps a show live through its own day.
  if (options.upcomingOnly) {
    query = query.gte("event_date", new Date().toISOString().slice(0, 10));
  }
  // #90: the fan surfaces are local - only show what's on in the current city.
  // A no-op while every show is in Madrid, but it makes "what's on in Madrid"
  // literally true and stops a stray out-of-city show leaking into the feed.
  if (options.city) query = query.eq("city", options.city);
  const { data } = await query;
  return ((data as EventRow[]) ?? []).map(mapEvent);
}

// Used by the public /e/[id] page, so this runs unauthenticated as often as
// not. That's fine - "Events are viewable by everyone" is a real select policy,
// not an accident - but it does mean nothing sensitive may be added to events.
export async function fetchEventById(
  supabase: SupabaseClient,
  eventId: string
): Promise<EventItem | null> {
  const { data } = await supabase
    .from("events")
    .select("*, venues(address)")
    .eq("id", eventId)
    .maybeSingle();
  return data ? mapEvent(data as EventRow) : null;
}

/**
 * The show behind a pretty URL (#236): /event/yyyy/mm/dd/<slug> resolves by
 * slug alone, and the page compares the date itself so a rescheduled show redirects
 * rather than 404s. Null when nothing matches - and null, not a throw, on a
 * database where addendum_073 hasn't run (42703, undefined column): no such
 * link can have been handed out there anyway.
 */
export async function fetchEventBySlug(
  supabase: SupabaseClient,
  slug: string
): Promise<EventItem | null> {
  const { data, error } = await supabase
    .from("events")
    .select("*, venues(address)")
    .eq("slug", slug)
    .maybeSingle();
  if (error) return null;
  return data ? mapEvent(data as EventRow) : null;
}

export async function fetchContentPosts(supabase: SupabaseClient): Promise<ContentPost[]> {
  // select("*") already includes the headline/accent_color columns added in
  // addendum_029, so text announcements come through with no query change.
  // The profiles embed rides the artist_id FK for the reel avatar (#123);
  // artist_photo_url is already public-API-readable, so no new grant.
  const { data } = await supabase
    .from("content_posts")
    .select("*, profiles(artist_photo_url)")
    // Moderation-hidden posts (addendum_031) drop out of the feed but stay in
    // the table for the report trail.
    .is("hidden_at", null)
    .order("created_at", { ascending: false });
  // Intro reels (#143) live on the artist's profile, not in For You. Filtered in
  // JS rather than the query so a pre-addendum_038 DB (no is_intro column) still
  // returns the feed instead of erroring; isIntro reads false there anyway.
  return ((data as ContentPostRow[]) ?? []).map(mapContentPost).filter((p) => !p.isIntro);
}

/**
 * Everything an organiser has posted - gig reels, photos and announcements - for
 * the Content tab on their profile (#115/#195), newest first. Excludes the intro
 * reel (shown separately beside the bio) and moderation-hidden posts. Returns []
 * on any error so the profile still renders if content_posts isn't reachable
 * (pre-migration, or a transient read failure) - an empty Content tab, not a
 * crashed page.
 */
export async function fetchContentByArtist(
  supabase: SupabaseClient,
  artistId: string
): Promise<ContentPost[]> {
  const { data, error } = await supabase
    .from("content_posts")
    .select("*, profiles(artist_photo_url)")
    .eq("artist_id", artistId)
    .is("hidden_at", null)
    .order("created_at", { ascending: false });
  if (error) return [];
  return ((data as ContentPostRow[]) ?? []).map(mapContentPost).filter((p) => !p.isIntro);
}

/**
 * The artist's pinned introduction reel (#143), or null if they haven't set one.
 * Returns null — degrading silently — if the column doesn't exist yet
 * (addendum_038 not run) so the profile still renders in the deploy→migration
 * gap.
 */
export async function fetchArtistIntro(
  supabase: SupabaseClient,
  artistId: string
): Promise<ContentPost | null> {
  const { data, error } = await supabase
    .from("content_posts")
    .select("*, profiles(artist_photo_url)")
    .eq("artist_id", artistId)
    .eq("is_intro", true)
    .is("hidden_at", null)
    .maybeSingle();
  if (error || !data) return null;
  return mapContentPost(data as ContentPostRow);
}

/**
 * Recent artist intro reels for the For You feed (#143 → discovery), newest
 * first. These are the "meet a new artist" cards injected among the gig reels.
 * Returns [] if the column/table isn't there yet (addendum_038 not run).
 */
export async function fetchIntroReels(
  supabase: SupabaseClient,
  limit = 10
): Promise<ContentPost[]> {
  const { data, error } = await supabase
    .from("content_posts")
    .select("*, profiles(artist_photo_url)")
    .eq("is_intro", true)
    .is("hidden_at", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return ((data as ContentPostRow[]) ?? []).map(mapContentPost);
}

export async function fetchShowContent(
  supabase: SupabaseClient,
  eventId: string
): Promise<ContentPost[]> {
  const { data } = await supabase
    .from("content_posts")
    .select("*, profiles(artist_photo_url)")
    .eq("event_id", eventId)
    .is("hidden_at", null)
    .order("created_at", { ascending: true });
  return ((data as ContentPostRow[]) ?? []).map(mapContentPost);
}

export async function fetchSavedEventIds(
  supabase: SupabaseClient,
  userId: string
): Promise<string[]> {
  const { data } = await supabase
    .from("saved_events")
    .select("event_id")
    .eq("user_id", userId);
  return (data ?? []).map((row) => row.event_id as string);
}

// Returns whether the write actually landed, so callers can roll back their
// optimistic UI instead of showing a heart that isn't saved. A delete blocked
// by RLS matches zero rows and returns no error, so the .select() is what
// makes a silent refusal detectable - same pattern as show/ticket hiding.
export async function toggleSavedEvent(
  supabase: SupabaseClient,
  userId: string,
  eventId: string,
  currentlySaved: boolean
): Promise<boolean> {
  if (currentlySaved) {
    const { data, error } = await supabase
      .from("saved_events")
      .delete()
      .eq("user_id", userId)
      .eq("event_id", eventId)
      .select("event_id");
    return !error && (data?.length ?? 0) > 0;
  }

  const { error } = await supabase
    .from("saved_events")
    .insert({ user_id: userId, event_id: eventId });
  // A duplicate key means it was already saved - the desired end state either
  // way, so don't treat it as a failure and bounce the heart back.
  return !error || error.code === "23505";
}

export async function fetchTickets(
  supabase: SupabaseClient,
  userId: string
): Promise<Ticket[]> {
  const { data } = await supabase
    .from("tickets")
    .select("*")
    .eq("user_id", userId)
    .is("hidden_at", null)
    .order("purchased_at", { ascending: false });
  return ((data as TicketRow[]) ?? []).map(mapTicket);
}

/**
 * ticketId → claim token for the caller's own tickets that have a transfer
 * link out (#145). Drives the "transfer pending" badge and the cancel button in
 * the ticket sheet. RLS scopes the ticket_transfers rows to from_user_id, so
 * this only ever returns the caller's own. Returns {} — degrading silently — if
 * the table isn't there yet (42P01, addendum_037 not run) so the app works in
 * the gap between deploy and migration.
 */
export async function fetchPendingTransfers(
  supabase: SupabaseClient
): Promise<Record<string, string>> {
  const { data, error } = await supabase
    .from("ticket_transfers")
    .select("ticket_id, token")
    .eq("status", "pending");
  if (error) return {};
  const map: Record<string, string> = {};
  for (const row of (data ?? []) as { ticket_id: string; token: string }[]) {
    map[row.ticket_id] = row.token;
  }
  return map;
}

// Ticket ids the current fan has an open refund request on (#146), so the
// owned-ticket sheet can show a "requested" state. RLS scopes this to the
// caller's own rows; returns [] on a pre-addendum_056 DB (42P01).
export async function fetchPendingRefundRequests(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await supabase
    .from("refund_requests")
    .select("ticket_id")
    .eq("status", "pending");
  if (error) return [];
  return ((data ?? []) as { ticket_id: string }[]).map((r) => r.ticket_id);
}

export async function validateDiscountCode(
  supabase: SupabaseClient,
  code: string,
  eventId: string
): Promise<Discount | null> {
  // Exact match, not ilike: `%` and `_` are LIKE wildcards, so a promo code of
  // "%" would otherwise match every discount in the table (and then blow up in
  // maybeSingle). Admin stores codes uppercased.
  const { data } = await supabase
    .from("discounts")
    .select("*")
    .eq("code", code.trim().toUpperCase())
    .eq("active", true)
    .maybeSingle();

  if (!data) return null;
  const discount = mapDiscount(data as DiscountRow);

  if (discount.eventId && discount.eventId !== eventId) return null;
  if (discount.expiresAt && new Date(discount.expiresAt).getTime() < Date.now()) return null;
  if (discount.maxUses !== null && discount.usedCount >= discount.maxUses) return null;

  return discount;
}

export function applyDiscount(subtotal: number, discount: Discount | null): number {
  if (!discount) return subtotal;
  const discounted =
    discount.type === "percent"
      ? subtotal * (1 - discount.value / 100)
      : subtotal - discount.value;
  return Math.max(0, Math.round(discounted * 100) / 100);
}

export interface ShowBuyer {
  ticketId: string;
  username: string;
  quantity: number;
  pricePaid: number;
  purchasedAt: string;
  checkedInAt: string | null;
  refunded: boolean;
}

// RLS ("Artists can view tickets for their own events") scopes this to the
// caller's own shows - an artist asking for someone else's event id just
// gets an empty list back rather than an error.
export async function fetchShowBuyers(
  supabase: SupabaseClient,
  eventId: string
): Promise<ShowBuyer[]> {
  const { data: tickets } = await supabase
    .from("tickets")
    .select("*")
    .eq("event_id", eventId)
    .order("purchased_at", { ascending: false });

  const rows = (tickets as TicketRow[]) ?? [];
  if (rows.length === 0) return [];

  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, username")
    .in("id", [...new Set(rows.map((t) => t.user_id))]);

  const usernameById = new Map((profiles ?? []).map((p) => [p.id, p.username as string]));

  return rows.map((t) => ({
    ticketId: t.id,
    username: usernameById.get(t.user_id) ?? "-",
    quantity: t.quantity,
    pricePaid: Number(t.price_paid),
    purchasedAt: t.purchased_at,
    checkedInAt: t.checked_in_at,
    refunded: t.refunded,
  }));
}

/**
 * The door's guest list for a show: every live (unrefunded) ticket with the
 * buyer's name (guest orders) or username, seat and tier, for finding someone and checking them in by
 * hand. Works with whichever client it is handed: the organiser's own (RLS
 * decides which shows' tickets they can read - exactly the set they can scan)
 * or the service-role client behind a door link. Usernames are a public
 * profile column; nothing about money is read.
 */
export async function fetchGuestList(
  supabase: SupabaseClient,
  eventId: string
): Promise<GuestEntry[]> {
  const read = (columns: string) =>
    supabase.from("tickets").select(columns).eq("event_id", eventId).eq("refunded", false);
  const columns = "id, user_id, quantity, seat, tier_id, checked_in_at, refunded";
  let { data, error } = await read(`${columns}, buyer_name`);
  // Before addendum_077 there are no names to show, but there is still a list.
  if (buyerNameMissing(error)) ({ data, error } = await read(columns));
  if (error || !data) return [];
  const rows = data as unknown as {
    id: string;
    user_id: string;
    quantity: number;
    seat: number | null;
    tier_id: string | null;
    checked_in_at: string | null;
    buyer_name?: string | null;
  }[];
  if (rows.length === 0) return [];

  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const tierIds = [...new Set(rows.map((r) => r.tier_id).filter((id): id is string => !!id))];
  const [{ data: profiles }, { data: tiers }] = await Promise.all([
    supabase.from("profiles").select("id, username").in("id", userIds),
    tierIds.length > 0
      ? supabase.from("event_tiers").select("id, name").in("id", tierIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  const usernameById = new Map((profiles ?? []).map((p) => [p.id as string, p.username as string]));
  const tierById = new Map((tiers ?? []).map((t) => [t.id as string, t.name as string]));

  return rows.map((r) => ({
    ticketId: r.id,
    // A buyer whose profile is gone (account deleted) still holds a seat; the
    // row stays so the count is honest, with a dash where the name was.
    username: usernameById.get(r.user_id) ?? "-",
    name: r.buyer_name ?? null,
    quantity: r.quantity,
    seat: r.seat ?? null,
    tierName: r.tier_id ? (tierById.get(r.tier_id) ?? null) : null,
    checkedInAt: r.checked_in_at,
  }));
}

export interface ShowTicketCounts {
  /** Every ticket row ever written for this show, refunded ones included. */
  total: number;
  /** Tickets that still entitle someone to walk in - i.e. not refunded. */
  live: number;
}

// `events.sold` is a live capacity counter: a refund decrements it, so a show
// that sold out and was fully refunded reads `sold = 0` while its ticket rows
// are still on file. The delete policy cares about the rows, not the counter,
// so anything deciding whether a show can be deleted has to ask this instead.
export async function fetchShowTicketCounts(
  supabase: SupabaseClient,
  eventId: string
): Promise<ShowTicketCounts> {
  const { data } = await supabase.from("tickets").select("refunded").eq("event_id", eventId);
  const rows = (data ?? []) as { refunded: boolean }[];
  return { total: rows.length, live: rows.filter((row) => !row.refunded).length };
}

// Which platform artists are tagged on a show. Ids only - the lineup names
// themselves still live on events.lineup, so an untagged act keeps working.
export async function fetchTaggedArtistIds(
  supabase: SupabaseClient,
  eventId: string
): Promise<string[]> {
  const { data } = await supabase
    .from("event_artists")
    .select("profile_id")
    .eq("event_id", eventId);
  return (data ?? []).map((row) => row.profile_id as string);
}

// The tagged artists' public identity - id + names - so a printed line-up name
// can be linked to the artist's profile when it matches (#lineup links).
// event_artists and the public profile columns are world-readable, so this runs
// on the fan's own session.
export async function fetchTaggedArtistProfiles(
  supabase: SupabaseClient,
  eventId: string
): Promise<TaggedArtist[]> {
  const { data } = await supabase
    .from("event_artists")
    .select("profiles(id, username, artist_name)")
    .eq("event_id", eventId);
  return ((data ?? []) as unknown as {
    profiles: { id: string; username: string; artist_name: string | null } | null;
  }[])
    .map((row) => row.profiles)
    .filter((p): p is NonNullable<typeof p> => !!p)
    .map((p) => ({ id: p.id, username: p.username, artistName: p.artist_name }));
}

// Shows an artist was tagged on but doesn't own. Kept separate from
// fetchShowsByArtist so the Manage view can never offer management controls on
// a show that isn't theirs.
export async function fetchTaggedShows(
  supabase: SupabaseClient,
  artistId: string
): Promise<EventItem[]> {
  const { data } = await supabase
    .from("event_artists")
    .select("events(*, venues(address))")
    .eq("profile_id", artistId);

  return ((data ?? []) as unknown as { events: EventRow | null }[])
    .map((row) => row.events)
    .filter((event): event is EventRow => Boolean(event) && event!.artist_id !== artistId)
    .map(mapEvent)
    .sort((a, b) => a.date.localeCompare(b.date));
}

// Shows the fan actually turned up to - a ticket scanned at the door
// (checked_in_at set), joined to its event. Powers the past-events poster wall
// on the fan profile (#116). "Attended" means scanned in, not "the date has
// passed", matching attendedCount and the Tickets tab's "Where you've been"
// (SavedClient) - a ticket bought and never used isn't a gig you were at.
// hidden_at is respected so the wall matches the count, and events are
// de-duplicated (two tickets to one show is still one memory) and shown newest
// first.
// The poster wall (#116): shows the fan attended, newest-first. Two sources,
// unioned and de-duplicated: MadGigz tickets that were SCANNED IN at the door,
// and shows the fan MANUALLY marked "I was there" (attended_events) - the latter
// is how a gig bought outside the app reaches the wall. Degrades gracefully
// before addendum_049: the manual read errors (42P01) and just contributes
// nothing, leaving the scanned-in tickets.
export async function fetchAttendedEvents(
  supabase: SupabaseClient,
  userId: string
): Promise<EventItem[]> {
  const [ticketsRes, manualRes] = await Promise.all([
    supabase
      .from("tickets")
      .select("checked_in_at, events(*, venues(address))")
      .eq("user_id", userId)
      .not("checked_in_at", "is", null)
      .is("hidden_at", null),
    supabase.from("attended_events").select("events(*, venues(address))").eq("user_id", userId),
  ]);

  const rows: (EventRow | null)[] = [
    ...((ticketsRes.data ?? []) as unknown as { events: EventRow | null }[]).map((r) => r.events),
    ...((manualRes.data ?? []) as unknown as { events: EventRow | null }[]).map((r) => r.events),
  ];

  const seen = new Set<string>();
  return rows
    .filter((event): event is EventRow => Boolean(event))
    .filter((event) => {
      if (seen.has(event.id)) return false;
      seen.add(event.id);
      return true;
    })
    .map(mapEvent)
    .sort((a, b) => b.date.localeCompare(a.date));
}

// Shows the fan answered "No, I didn't go" to on the "Were you there?" prompt
// (#116) - so the prompt excludes them for good. Returns just the ids; degrades
// to [] if not_attended_events isn't there yet (42P01), which means the prompt
// shows every candidate, the pre-migration behaviour.
export async function fetchNotAttendedEventIds(
  supabase: SupabaseClient,
  userId: string
): Promise<string[]> {
  const { data } = await supabase
    .from("not_attended_events")
    .select("event_id")
    .eq("user_id", userId);
  return ((data ?? []) as { event_id: string }[]).map((row) => row.event_id);
}

// Shows the fan saved whose date has already passed - the candidates for the
// profile's "Were you there?" prompt. The complement of the upcoming-only Saved
// grid (#180). Caller subtracts the ones already on the wall.
export async function fetchPastSavedEvents(
  supabase: SupabaseClient,
  userId: string
): Promise<EventItem[]> {
  const today = new Date().toISOString().slice(0, 10);
  const { data } = await supabase
    .from("saved_events")
    .select("events(*, venues(address))")
    .eq("user_id", userId);

  const seen = new Set<string>();
  return ((data ?? []) as unknown as { events: EventRow | null }[])
    .map((row) => row.events)
    .filter((event): event is EventRow => Boolean(event))
    .filter((event) => event.active !== false && event.event_date < today)
    .filter((event) => {
      if (seen.has(event.id)) return false;
      seen.add(event.id);
      return true;
    })
    .map(mapEvent)
    .sort((a, b) => b.date.localeCompare(a.date));
}

// Whether the fan has manually marked this one show "I was there" (#116 manual
// path). Only reflects the manual mark, which is what the toggle controls; a
// scanned-in ticket puts a show on the wall independently. Graceful pre-migration.
export async function fetchIsManuallyAttended(
  supabase: SupabaseClient,
  userId: string,
  eventId: string
): Promise<boolean> {
  const { data } = await supabase
    .from("attended_events")
    .select("event_id")
    .eq("user_id", userId)
    .eq("event_id", eventId)
    .maybeSingle();
  return Boolean(data);
}

// The shows a fan hearted (saved_events) that are still to come, for the
// tappable "Saved" grid on the fan profile (#180). Mirrors fetchAttendedEvents:
// embed the event row, dedup, map. Two differences: it's keyed on the save, not
// a scanned ticket, and it drops shows whose date has passed (Vir's call) - a
// saved gig that's over is no longer something to go to, so it falls off. Same
// UTC date-only "today" and >= (live through its own day) as fetchEvents/#141.
// Soonest-first, because this is a to-do list, not a memory wall.
export async function fetchSavedEvents(
  supabase: SupabaseClient,
  userId: string
): Promise<EventItem[]> {
  const today = new Date().toISOString().slice(0, 10);
  const { data } = await supabase
    .from("saved_events")
    .select("events(*, venues(address))")
    .eq("user_id", userId);

  const seen = new Set<string>();
  return ((data ?? []) as unknown as { events: EventRow | null }[])
    .map((row) => row.events)
    .filter((event): event is EventRow => Boolean(event))
    .filter((event) => event.active !== false && event.event_date >= today)
    .filter((event) => {
      if (seen.has(event.id)) return false;
      seen.add(event.id);
      return true;
    })
    .map(mapEvent)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchShowsByArtist(
  supabase: SupabaseClient,
  artistId: string
): Promise<EventItem[]> {
  const { data } = await supabase
    .from("events")
    .select("*, venues(address)")
    .eq("artist_id", artistId)
    .order("event_date");
  return ((data as EventRow[]) ?? []).map(mapEvent);
}

// Shows a promoter or venue booked (#88), for their own profile - the mobile
// home for managing and scanning them, exactly as fetchMadGigzShows is for an
// admin. Reads through the caller's own client: events are world-readable, and
// pro_account_id is a plain uuid column like artist_id.
export async function fetchShowsByProAccount(
  supabase: SupabaseClient,
  proAccountId: string
): Promise<EventItem[]> {
  const { data, error } = await supabase
    .from("events")
    .select("*, venues(address)")
    .eq("pro_account_id", proAccountId)
    .order("event_date");
  // Pre-addendum_051 the column isn't there; an empty list is the honest answer
  // rather than a crashed profile page.
  if (error) return [];
  return ((data as EventRow[]) ?? []).map(mapEvent);
}

// MadGigz-organised gigs: ownerless (no artist_id) and MadGigz-ticketed
// (internal). Surfaced on an admin's own profile so they manage and scan them
// like an artist's own shows (#157) - the natural home on mobile, rather than
// the admin panel. Externally-ticketed ownerless imports are excluded: there
// are no MadGigz tickets to scan on those. Events are world-readable, so the
// admin's session can read these directly.
export async function fetchMadGigzShows(supabase: SupabaseClient): Promise<EventItem[]> {
  const { data } = await supabase
    .from("events")
    .select("*, venues(address)")
    .is("artist_id", null)
    .eq("ticketing_mode", "internal")
    .order("event_date");
  return ((data as EventRow[]) ?? []).map(mapEvent);
}
