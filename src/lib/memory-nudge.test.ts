import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { memoryNudgeDates, memoryNudgeRows, notifyMorningAfter } from "./memory-nudge";

// The morning-after nudge. Who gets one is pure and pinned here. The job itself
// can't be tried against a database from a unit test, so its promises - never
// throw, stay quiet until addendum_074 is run, survive a missing table - are
// pinned against a stand-in client that answers the way PostgREST would.

const at = (userId: string, eventId: string) => ({ userId, eventId });

describe("memoryNudgeRows", () => {
  it("writes one row per fan per gig however many tickets they held", () => {
    const rows = memoryNudgeRows(
      [at("ana", "gig1"), at("ana", "gig1"), at("ana", "gig1"), at("beto", "gig1")],
      [],
      []
    );
    expect(rows).toEqual([
      { recipient_id: "ana", event_id: "gig1", type: "memory_nudge" },
      { recipient_id: "beto", event_id: "gig1", type: "memory_nudge" },
    ]);
  });

  it("nudges the same fan once for each gig they were at", () => {
    const rows = memoryNudgeRows([at("ana", "gig1"), at("ana", "gig2")], [], []);
    expect(rows.map((r) => r.event_id)).toEqual(["gig1", "gig2"]);
  });

  it("drops a fan who already has a photo on that gig, but not on another", () => {
    const rows = memoryNudgeRows(
      [at("ana", "gig1"), at("ana", "gig2"), at("beto", "gig1")],
      [at("ana", "gig1"), at("ana", "gig1")],
      []
    );
    expect(rows).toEqual([
      { recipient_id: "ana", event_id: "gig2", type: "memory_nudge" },
      { recipient_id: "beto", event_id: "gig1", type: "memory_nudge" },
    ]);
  });

  it("drops anyone already nudged", () => {
    const rows = memoryNudgeRows(
      [at("ana", "gig1"), at("beto", "gig1")],
      [],
      [at("ana", "gig1")]
    );
    expect(rows).toEqual([{ recipient_id: "beto", event_id: "gig1", type: "memory_nudge" }]);
  });

  it("returns nothing for nobody", () => {
    expect(memoryNudgeRows([], [], [])).toEqual([]);
    expect(memoryNudgeRows([], [at("ana", "gig1")], [at("beto", "gig1")])).toEqual([]);
  });
});

describe("memoryNudgeDates", () => {
  it("is yesterday and the day before in UTC, at the hour the cron runs", () => {
    expect(memoryNudgeDates(new Date("2026-12-10T03:00:00Z"))).toEqual(["2026-12-09", "2026-12-08"]);
  });

  it("crosses a month and a year boundary", () => {
    expect(memoryNudgeDates(new Date("2027-01-01T03:00:00Z"))).toEqual(["2026-12-31", "2026-12-30"]);
  });
});

// ---- The job, against a stand-in for the service-role client ----

type Row = Record<string, unknown>;
type Answer = { data?: Row[]; error?: { code: string } };

interface Fake {
  admin: SupabaseClient;
  /** Every insert attempted, in order - a batch is an array, a retry is one row. */
  inserts: unknown[];
  /** The filters each table was read with. */
  filters: Record<string, unknown[][]>;
}

// Just enough of the query builder for what the job calls: chainable filters,
// range() paging over the canned rows, and a result when awaited.
function fakeAdmin(
  tables: Record<string, Answer>,
  onInsert: (payload: unknown, attempt: number) => { code: string } | null = () => null
): Fake {
  const inserts: unknown[] = [];
  const filters: Record<string, unknown[][]> = {};

  const admin = {
    from(table: string) {
      let range: [number, number] | null = null;
      let insertError: { code: string } | null | undefined;
      const builder = {
        select: () => builder,
        order: () => builder,
        eq: (...args: unknown[]) => note("eq", args),
        in: (...args: unknown[]) => note("in", args),
        not: (...args: unknown[]) => note("not", args),
        is: (...args: unknown[]) => note("is", args),
        range(from: number, to: number) {
          range = [from, to];
          return builder;
        },
        insert(payload: unknown) {
          inserts.push(payload);
          insertError = onInsert(payload, inserts.length);
          return builder;
        },
        then(resolve: (value: { data: Row[] | null; error: { code: string } | null }) => unknown) {
          if (insertError !== undefined) return resolve({ data: null, error: insertError });
          const answer = tables[table] ?? { data: [] };
          if (answer.error) return resolve({ data: null, error: answer.error });
          const all = answer.data ?? [];
          return resolve({ data: range ? all.slice(range[0], range[1] + 1) : all, error: null });
        },
      };
      function note(op: string, args: unknown[]) {
        (filters[table] ??= []).push([op, ...args]);
        return builder;
      }
      return builder;
    },
  } as unknown as SupabaseClient;

  return { admin, inserts, filters };
}

const NOW = new Date("2026-12-10T03:00:00Z");
const nudge = (recipient_id: string, event_id: string) => ({ recipient_id, event_id, type: "memory_nudge" });

describe("notifyMorningAfter", () => {
  afterEach(() => vi.restoreAllMocks());

  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

  it("nudges scanned-in and manually-marked fans once each, skipping photo owners and the already nudged", async () => {
    const errors = quiet();
    const fake = fakeAdmin({
      events: { data: [{ id: "gig1" }] },
      tickets: {
        data: [
          { user_id: "ana", event_id: "gig1" },
          { user_id: "ana", event_id: "gig1" },
          { user_id: "beto", event_id: "gig1" },
          { user_id: "dani", event_id: "gig1" },
        ],
      },
      attended_events: {
        data: [
          { user_id: "ana", event_id: "gig1" },
          { user_id: "carla", event_id: "gig1" },
        ],
      },
      fan_photos: { data: [{ user_id: "beto", event_id: "gig1" }] },
      notifications: { data: [{ recipient_id: "dani", event_id: "gig1" }] },
    });

    expect(await notifyMorningAfter(fake.admin, NOW)).toBe(2);
    expect(fake.inserts).toEqual([[nudge("ana", "gig1"), nudge("carla", "gig1")]]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("asks for live gigs from the last two days, and only scanned-in visible tickets", async () => {
    const fake = fakeAdmin({ events: { data: [{ id: "gig1" }] } });
    await notifyMorningAfter(fake.admin, NOW);

    expect(fake.filters.events).toEqual([
      ["in", "event_date", ["2026-12-09", "2026-12-08"]],
      ["eq", "active", true],
      ["eq", "cancelled", false],
    ]);
    expect(fake.filters.tickets).toEqual([
      ["in", "event_id", ["gig1"]],
      ["not", "checked_in_at", "is", null],
      ["is", "hidden_at", null],
    ]);
    expect(fake.filters.notifications).toBeUndefined();
    expect(fake.inserts).toEqual([]);
  });

  it("writes nothing when there was no gig", async () => {
    const fake = fakeAdmin({ events: { data: [] } });
    expect(await notifyMorningAfter(fake.admin, NOW)).toBe(0);
    expect(fake.filters.tickets).toBeUndefined();
    expect(fake.inserts).toEqual([]);
  });

  it("still nudges ticket holders when attended_events and fan_photos don't exist", async () => {
    const errors = quiet();
    const fake = fakeAdmin({
      events: { data: [{ id: "gig1" }] },
      tickets: { data: [{ user_id: "ana", event_id: "gig1" }] },
      attended_events: { error: { code: "PGRST205" } },
      fan_photos: { error: { code: "42P01" } },
    });

    expect(await notifyMorningAfter(fake.admin, NOW)).toBe(1);
    expect(fake.inserts).toEqual([[nudge("ana", "gig1")]]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("is silent and writes nothing until the addendum is run", async () => {
    const errors = quiet();
    for (const code of ["23514", "42P01", "PGRST205"]) {
      const fake = fakeAdmin(
        {
          events: { data: [{ id: "gig1" }] },
          tickets: { data: [{ user_id: "ana", event_id: "gig1" }] },
        },
        () => ({ code })
      );
      expect(await notifyMorningAfter(fake.admin, NOW)).toBe(0);
      // One attempt, not a row-by-row retry of something that can't succeed.
      expect(fake.inserts).toHaveLength(1);
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it("falls back to one row at a time on a concurrent double run and counts what lands", async () => {
    const errors = quiet();
    const fake = fakeAdmin(
      {
        events: { data: [{ id: "gig1" }] },
        tickets: {
          data: [
            { user_id: "ana", event_id: "gig1" },
            { user_id: "beto", event_id: "gig1" },
            { user_id: "carla", event_id: "gig1" },
          ],
        },
      },
      // The batch collides; then beto's row turns out to be the duplicate.
      (payload, attempt) =>
        attempt === 1 || (payload as { recipient_id: string }).recipient_id === "beto"
          ? { code: "23505" }
          : null
    );

    expect(await notifyMorningAfter(fake.admin, NOW)).toBe(2);
    expect(fake.inserts.slice(1)).toEqual([nudge("ana", "gig1"), nudge("beto", "gig1"), nudge("carla", "gig1")]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("logs any other insert failure and reports nothing written", async () => {
    const errors = quiet();
    const fake = fakeAdmin(
      {
        events: { data: [{ id: "gig1" }] },
        tickets: { data: [{ user_id: "ana", event_id: "gig1" }] },
      },
      () => ({ code: "23503" })
    );
    expect(await notifyMorningAfter(fake.admin, NOW)).toBe(0);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it("holds the run when it can't tell who already has photos", async () => {
    const errors = quiet();
    const fake = fakeAdmin({
      events: { data: [{ id: "gig1" }] },
      tickets: { data: [{ user_id: "ana", event_id: "gig1" }] },
      fan_photos: { error: { code: "57014" } },
    });
    expect(await notifyMorningAfter(fake.admin, NOW)).toBe(0);
    expect(fake.inserts).toEqual([]);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it("reads past PostgREST's 1000-row page", async () => {
    const crowd = Array.from({ length: 1001 }, (_, i) => ({ user_id: `fan${i}`, event_id: "gig1" }));
    const fake = fakeAdmin({
      events: { data: [{ id: "gig1" }] },
      tickets: { data: crowd },
      fan_photos: { data: [{ user_id: "fan1000", event_id: "gig1" }] },
    });
    expect(await notifyMorningAfter(fake.admin, NOW)).toBe(1000);
  });

  it("never throws, even if the client does", async () => {
    const errors = quiet();
    const admin = {
      from() {
        throw new Error("network down");
      },
    } as unknown as SupabaseClient;
    await expect(notifyMorningAfter(admin, NOW)).resolves.toBe(0);
    expect(errors).toHaveBeenCalledTimes(1);
  });
});
