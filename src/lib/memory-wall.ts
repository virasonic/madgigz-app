import type { FanPhoto } from "@/lib/fan-photos";
import type { EventItem } from "@/lib/types";

// The Memories wall (/recuerdos) as data: which tiles it shows and in what
// order, for the gig posters and the fan's own photos together. Pure - no DOM,
// no clock (today is passed in) - so the ordering and the "add photos"
// invitation can be pinned by tests; the collage only decides how big a tile is.

export type WallFilter = "both" | "posters" | "photos";

/**
 * How long after a gig its poster still invites the fan to add photos. Past
 * that the night is old news and the pill would just be clutter on every
 * poster; the show page still takes photos, the wall simply stops asking.
 */
export const WALL_INVITE_DAYS = 30;

/**
 * How many of the fan's photos the wall export may draw. The export loads
 * every one into a canvas, so it keeps the cap it always had rather than
 * following the wall's more generous read.
 */
const WALL_EXPORT_PHOTO_CAP = 120;

/** What a tile needs from a show and from a photo; the rest rides along. */
type WallEvent = Pick<EventItem, "id" | "date">;
type WallPhoto = Pick<FanPhoto, "id" | "eventId" | "createdAt">;

export type WallTile<E extends WallEvent = EventItem, P extends WallPhoto = FanPhoto> =
  | {
      kind: "poster";
      key: string;
      event: E;
      /** How many of the wall's photos are from this night. */
      photoCount: number;
      /** Recent night with no photos yet: the poster asks for them. */
      invite: boolean;
    }
  | { kind: "photo"; key: string; photo: P; event: E };

const DAY_MS = 86_400_000;

/** The yyyy-mm-dd of a date or timestamp, so both compare as calendar days. */
function day(iso: string): string {
  return iso.slice(0, 10);
}

/** `todayUtc` moved back `days` days, or null when it isn't a date at all. */
function daysBefore(todayUtc: string, days: number): string | null {
  const ms = Date.parse(`${day(todayUtc)}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  return new Date(ms - days * DAY_MS).toISOString().slice(0, 10);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The nights an artist played, for their "I played" wall: past by UTC date,
 * still listed (a hidden or cancelled show isn't one), each once however many
 * ways they are attached to it.
 */
export function playedNights<E extends WallEvent & Pick<EventItem, "active" | "cancelled">>(
  shows: readonly E[],
  todayUtc: string
): E[] {
  const seen = new Set<string>();
  return shows.filter((show) => {
    if (!show.active || show.cancelled || day(show.date) >= day(todayUtc) || seen.has(show.id)) return false;
    seen.add(show.id);
    return true;
  });
}

/**
 * The wall's tiles in display order.
 *
 * Nights run newest first. In "both", each poster is followed directly by that
 * night's photos, oldest upload first, so they read in the order they were
 * taken. "posters" drops the photo tiles but keeps what the poster says about
 * them (photoCount, invite); "photos" drops the posters and keeps the same
 * night order.
 *
 * A photo whose show is not in `events` is left off: the wall is the nights
 * the fan attended, and a photo from a night they have since unmarked has no
 * poster to sit beside. It is not deleted - it comes back with the night.
 *
 * `todayUtc` is "yyyy-mm-dd" in UTC. A poster invites photos when the night has
 * none, the gig is in the past by UTC date (date < today - the same rule the
 * upload gate uses, so the invitation never leads to a refusal) and it took
 * place within the last WALL_INVITE_DAYS days.
 */
export function buildWallTiles<E extends WallEvent, P extends WallPhoto>(
  events: readonly E[],
  photos: readonly P[],
  filter: WallFilter,
  todayUtc: string
): WallTile<E, P>[] {
  const byEvent = new Map<string, P[]>();
  for (const photo of photos) {
    const list = byEvent.get(photo.eventId);
    if (list) list.push(photo);
    else byEvent.set(photo.eventId, [photo]);
  }

  const today = day(todayUtc);
  const oldestInvited = daysBefore(todayUtc, WALL_INVITE_DAYS);
  const nights = [...events].sort((a, b) => compare(b.date, a.date));

  const tiles: WallTile<E, P>[] = [];
  for (const event of nights) {
    const mine = [...(byEvent.get(event.id) ?? [])].sort((a, b) => compare(a.createdAt, b.createdAt));
    if (filter !== "photos") {
      const date = day(event.date);
      tiles.push({
        kind: "poster",
        key: `poster-${event.id}`,
        event,
        photoCount: mine.length,
        invite: mine.length === 0 && oldestInvited !== null && date < today && date >= oldestInvited,
      });
    }
    if (filter !== "posters") {
      for (const photo of mine) tiles.push({ kind: "photo", key: `photo-${photo.id}`, photo, event });
    }
  }
  return tiles;
}

/**
 * The fan's photo URLs grouped by show, in the order given (the read is newest
 * upload first), which is the shape the wall export draws from. Unlike the
 * wall this keeps photos from nights that are no longer on it: the export
 * always drew every photo the fan has, and that is not this change's to alter.
 */
export function photoUrlsByEvent(
  photos: readonly Pick<FanPhoto, "eventId" | "mediaUrl">[],
  cap = WALL_EXPORT_PHOTO_CAP
): Record<string, string[]> {
  const byEvent: Record<string, string[]> = {};
  for (const photo of photos.slice(0, cap)) {
    if (!photo.mediaUrl || !photo.eventId) continue;
    (byEvent[photo.eventId] ??= []).push(photo.mediaUrl);
  }
  return byEvent;
}
