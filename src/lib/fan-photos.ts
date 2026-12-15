import type { SupabaseClient } from "@supabase/supabase-js";
import type { FanCard } from "@/lib/friends";

// #195 / #149 Phase C: fan photos on a show. Read side. Every reader degrades
// to [] on a database where addendum_060 hasn't run (table missing).

export type FanPhotoStatus = "pending" | "approved" | "hidden";

export interface FanPhoto {
  id: string;
  eventId: string;
  userId: string;
  mediaUrl: string;
  status: FanPhotoStatus;
  createdAt: string;
  /** The poster's public card; present when the query embedded it. */
  user: FanCard | null;
  /** Show title, when embedded (the artist strip and a friend's profile). */
  eventTitle: string | null;
}

interface FanPhotoRow {
  id: string;
  event_id: string;
  user_id: string;
  media_url: string;
  status: FanPhotoStatus;
  created_at: string;
  profiles?: { id: string; username: string; artist_photo_url: string | null } | null;
  events?: { title: string } | null;
}

/** How many photos one fan may add to one show. Mirrors the DB trigger. */
export const FAN_PHOTO_LIMIT = 3;

const MISSING = new Set(["42P01", "PGRST205"]);

function map(row: FanPhotoRow): FanPhoto {
  return {
    id: row.id,
    eventId: row.event_id,
    userId: row.user_id,
    mediaUrl: row.media_url,
    status: row.status,
    createdAt: row.created_at,
    user: row.profiles
      ? { id: row.profiles.id, username: row.profiles.username, photoUrl: row.profiles.artist_photo_url }
      : null,
    eventTitle: row.events?.title ?? null,
  };
}

const WITH_USER = "id, event_id, user_id, media_url, status, created_at, profiles!fan_photos_user_id_fkey(id, username, artist_photo_url)";

/**
 * Every photo on a show the caller is allowed to see: approved ones for
 * everyone, plus their own in any state, plus all of them for the organiser.
 * RLS does the filtering; this just asks.
 */
export async function fetchFanPhotosForEvent(
  supabase: SupabaseClient,
  eventId: string
): Promise<FanPhoto[]> {
  const { data, error } = await supabase
    .from("fan_photos")
    .select(WITH_USER)
    .eq("event_id", eventId)
    .order("created_at", { ascending: false });
  if (error) {
    if (!MISSING.has(error.code)) console.error("fetchFanPhotosForEvent failed:", error);
    return [];
  }
  return ((data ?? []) as unknown as FanPhotoRow[]).map(map);
}

// PostgREST carries an `in` list in the URL, so a long list of shows goes in
// slices rather than one request that outgrows it.
const EVENT_ID_CHUNK = 100;

/**
 * Photos in the given states across a set of shows, newest first: the Fan
 * photos tab on an organiser's public page (approved only) and on their own
 * profile (all three). The caller decides which shows count - the ones the page
 * bills - so a show they were tagged on is covered as well as one they created.
 * RLS still has the last word: anything not approved comes back only to the
 * fan, whoever runs the show, or an admin.
 */
export async function fetchFanPhotosForEvents(
  supabase: SupabaseClient,
  eventIds: readonly string[],
  statuses: readonly FanPhotoStatus[],
  limit = 300
): Promise<FanPhoto[]> {
  const ids = [...new Set(eventIds)];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += EVENT_ID_CHUNK) chunks.push(ids.slice(i, i + EVENT_ID_CHUNK));

  const results = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from("fan_photos")
        .select(`${WITH_USER}, events(title)`)
        .in("event_id", chunk)
        .in("status", [...statuses])
        .order("created_at", { ascending: false })
        .limit(limit)
    )
  );
  const photos: FanPhoto[] = [];
  for (const { data, error } of results) {
    if (error) {
      if (!MISSING.has(error.code)) console.error("fetchFanPhotosForEvents failed:", error);
      continue;
    }
    photos.push(...((data ?? []) as unknown as FanPhotoRow[]).map(map));
  }
  return photos.sort((x, y) => y.createdAt.localeCompare(x.createdAt)).slice(0, limit);
}

/** A fan's approved photos, newest first (a friend's profile strip). */
export async function fetchApprovedPhotosForFan(
  supabase: SupabaseClient,
  userId: string,
  limit = 12
): Promise<FanPhoto[]> {
  const { data, error } = await supabase
    .from("fan_photos")
    .select("id, event_id, user_id, media_url, status, created_at, events(title)")
    .eq("user_id", userId)
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    if (!MISSING.has(error.code)) console.error("fetchApprovedPhotosForFan failed:", error);
    return [];
  }
  return ((data ?? []) as unknown as FanPhotoRow[]).map(map);
}

/**
 * The fan's OWN photos in any status, newest first, for their Memories wall
 * and its export. A photo still in review, or one the artist hid, is still the
 * fan's memory: approval only gates the public surfaces. Run it with the fan's
 * own session client - RLS is what keeps this to their rows; the user_id filter
 * only stops the approved photos of other fans (readable by anyone) coming too.
 */
export async function fetchMyFanPhotos(
  supabase: SupabaseClient,
  userId: string,
  limit = 300
): Promise<FanPhoto[]> {
  const { data, error } = await supabase
    .from("fan_photos")
    .select("id, event_id, user_id, media_url, status, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    if (!MISSING.has(error.code)) console.error("fetchMyFanPhotos failed:", error);
    return [];
  }
  return ((data ?? []) as unknown as FanPhotoRow[]).map(map);
}

/** Whether this account played the show: it is theirs, or they are tagged on it. */
export async function playedEvent(
  supabase: SupabaseClient,
  userId: string,
  eventId: string
): Promise<boolean> {
  const [own, tagged] = await Promise.all([
    supabase.from("events").select("id").eq("id", eventId).eq("artist_id", userId).maybeSingle(),
    supabase
      .from("event_artists")
      .select("event_id")
      .eq("event_id", eventId)
      .eq("profile_id", userId)
      .maybeSingle(),
  ]);
  return Boolean(own.data || tagged.data);
}

/** Photos waiting for review on one show, for the manage-show badge. */
export async function fetchPendingPhotoCount(
  supabase: SupabaseClient,
  eventId: string
): Promise<number> {
  const { count, error } = await supabase
    .from("fan_photos")
    .select("id", { count: "exact", head: true })
    .eq("event_id", eventId)
    .eq("status", "pending");
  if (error) return 0;
  return count ?? 0;
}
