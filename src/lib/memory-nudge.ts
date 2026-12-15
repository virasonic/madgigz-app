import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "@/lib/payouts";

// The morning-after nudge (Memories): the day after a gig, everyone who was
// there gets ONE notification inviting them to add their photos. Written by the
// nightly cron on the service role, because clients cannot insert notifications.
// The row behind the bell is also what becomes a push, held until 10:00 Madrid
// time by addendum_076 so the cron's 03:00 doesn't wake anyone.

/** One fan at one gig. */
export interface FanGig {
  userId: string;
  eventId: string;
}

export interface MemoryNudgeRow {
  recipient_id: string;
  event_id: string;
  type: "memory_nudge";
}

const key = (p: FanGig) => `${p.userId}:${p.eventId}`;

/**
 * Who still needs nudging. One row per fan per gig - somebody scanned in on four
 * tickets, or scanned in AND marked "I was there", wants one notification.
 * Anyone who has already added a photo to that gig is left alone (they found
 * the feature without being asked), as is anyone nudged on an earlier run.
 */
export function memoryNudgeRows(
  attendees: FanGig[],
  withPhotos: FanGig[],
  alreadyNudged: FanGig[]
): MemoryNudgeRow[] {
  const skip = new Set([...withPhotos, ...alreadyNudged].map(key));
  const rows = new Map<string, MemoryNudgeRow>();
  for (const a of attendees) {
    const k = key(a);
    if (skip.has(k) || rows.has(k)) continue;
    rows.set(k, { recipient_id: a.userId, event_id: a.eventId, type: "memory_nudge" });
  }
  return [...rows.values()];
}

/**
 * The gig dates a run covers: yesterday and the day before, in UTC. UTC because
 * the upload gate is `event_date < current_date` in the database, so yesterday's
 * gig is exactly the newest one a fan can add photos to. Two days so a single
 * missed run is caught up; the unique index makes the overlap harmless.
 */
export function memoryNudgeDates(now: Date): [string, string] {
  const today = now.toISOString().slice(0, 10);
  return [addDays(today, -1), addDays(today, -2)];
}

interface DbError {
  code?: string;
  message?: string;
}

// Postgres says 42P01 for a missing table; PostgREST answers PGRST205 when the
// table isn't in its schema cache, which is what an unmigrated project returns.
const TABLE_MISSING = new Set(["42P01", "PGRST205"]);

// 23514 = 'memory_nudge' isn't in notifications_type_check yet, i.e.
// addendum_074 hasn't been run. Expected between the deploy and the SQL.
const NOT_READY = new Set(["23514", ...TABLE_MISSING]);

function isTableMissing(error: DbError): boolean {
  return TABLE_MISSING.has(error.code ?? "");
}

// PostgREST caps a response at 1000 rows without saying so. Three photos each
// from a full room is past that, and a silently short list of photo owners
// would nudge people who have already posted - so read in pages.
const PAGE = 1000;
const MAX_ROWS = 50_000;

async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError | null }>
): Promise<{ rows: T[]; error: DbError | null }> {
  const rows: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) return { rows: [], error };
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return { rows, error: null };
}

interface AttendanceRow {
  user_id: string;
  event_id: string;
}

const toFanGig = (r: AttendanceRow): FanGig => ({ userId: r.user_id, eventId: r.event_id });

/**
 * Nudges everyone who was at a gig yesterday (or the day before) and hasn't
 * added a photo yet. Returns how many notifications were written.
 *
 * Never throws and never fails the job: it shares a route with the account
 * purge, which is the part that matters. Until addendum_074 is run the insert is
 * refused and this quietly returns 0.
 */
export async function notifyMorningAfter(
  admin: SupabaseClient,
  now: Date = new Date()
): Promise<number> {
  let written = 0;

  try {
    const events = await readAll<{ id: string }>((from, to) =>
      admin
        .from("events")
        .select("id")
        .in("event_date", memoryNudgeDates(now))
        .eq("active", true)
        .eq("cancelled", false)
        .order("id")
        .range(from, to)
    );
    if (events.error) {
      console.error("notifyMorningAfter: reading events failed:", events.error);
      return 0;
    }
    const eventIds = events.rows.map((e) => e.id);
    if (eventIds.length === 0) return 0;

    // Attendance is the same two sources the upload gate accepts
    // (attended_event, addendum_067): a ticket scanned at the door, or a manual
    // "I was there". Either one failing to read costs only its own people - a
    // database without attended_events still nudges the ticket holders - and
    // whoever is missed tonight is picked up by tomorrow's look-back.
    const scanned = await readAll<AttendanceRow>((from, to) =>
      admin
        .from("tickets")
        .select("user_id, event_id")
        .in("event_id", eventIds)
        .not("checked_in_at", "is", null)
        .is("hidden_at", null)
        .order("id")
        .range(from, to)
    );
    if (scanned.error) {
      console.error("notifyMorningAfter: reading tickets failed:", scanned.error);
    }

    const marked = await readAll<AttendanceRow>((from, to) =>
      admin
        .from("attended_events")
        .select("user_id, event_id")
        .in("event_id", eventIds)
        .order("user_id")
        .order("event_id")
        .range(from, to)
    );
    if (marked.error && !isTableMissing(marked.error)) {
      console.error("notifyMorningAfter: reading attended_events failed:", marked.error);
    }

    const attendees = [...scanned.rows, ...marked.rows].map(toFanGig);
    if (attendees.length === 0) return 0;

    // No fan_photos table means nobody has a photo, so nobody is dropped. Any
    // other failure stops the run instead: an "add your photos" sent to someone
    // who already has can't be taken back, whereas a skipped night is caught up
    // tomorrow.
    const photos = await readAll<AttendanceRow>((from, to) =>
      admin
        .from("fan_photos")
        .select("user_id, event_id")
        .in("event_id", eventIds)
        .order("id")
        .range(from, to)
    );
    if (photos.error && !isTableMissing(photos.error)) {
      console.error("notifyMorningAfter: reading fan_photos failed:", photos.error);
      return 0;
    }

    // Pre-read rather than upsert: the unique index on (recipient_id, event_id)
    // is partial, and PostgREST can't send the predicate Postgres needs to use
    // one as an ON CONFLICT target (42P10 - see notifyUpcomingEvents).
    const nudged = await readAll<{ recipient_id: string; event_id: string }>((from, to) =>
      admin
        .from("notifications")
        .select("recipient_id, event_id")
        .eq("type", "memory_nudge")
        .in("event_id", eventIds)
        .order("id")
        .range(from, to)
    );
    if (nudged.error) {
      if (!isTableMissing(nudged.error)) {
        console.error("notifyMorningAfter: reading notifications failed:", nudged.error);
      }
      return 0;
    }

    const fresh = memoryNudgeRows(
      attendees,
      photos.rows.map(toFanGig),
      nudged.rows.map((n) => ({ userId: n.recipient_id, eventId: n.event_id }))
    );
    if (fresh.length === 0) return 0;

    const { error } = await admin.from("notifications").insert(fresh);
    if (!error) {
      written = fresh.length;
      return written;
    }

    if (error.code !== "23505") {
      if (!NOT_READY.has(error.code ?? "")) {
        console.error("notifyMorningAfter: insert failed:", error);
      }
      return 0;
    }

    // 23505 = another run got in between the pre-read and the insert, and one
    // duplicate rejects the whole batch. Go one at a time so the rows that
    // aren't duplicates still land, and count only those.
    for (const row of fresh) {
      const { error: rowError } = await admin.from("notifications").insert(row);
      if (!rowError) {
        written += 1;
      } else if (rowError.code !== "23505") {
        console.error("notifyMorningAfter: insert failed:", rowError);
        break;
      }
    }
  } catch (err) {
    console.error("notifyMorningAfter threw:", err);
  }

  return written;
}
