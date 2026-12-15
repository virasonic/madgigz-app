import { describe, expect, it } from "vitest";
import { WALL_INVITE_DAYS, buildWallTiles, photoUrlsByEvent, playedNights } from "./memory-wall";

const TODAY = "2026-12-10";

const event = (id: string, date: string) => ({ id, date });
const photo = (id: string, eventId: string, createdAt: string) => ({
  id,
  eventId,
  createdAt,
  mediaUrl: `https://cdn.test/${id}.jpg`,
});

// Three nights, deliberately out of order; the reader hands photos back newest
// upload first, so that is the order they arrive in here too.
const EVENTS = [event("mid", "2026-11-20"), event("new", "2026-12-05"), event("old", "2026-06-01")];
const PHOTOS = [
  photo("n2", "new", "2026-12-06T10:05:00+00:00"),
  photo("n1", "new", "2026-12-06T10:00:00+00:00"),
  photo("o1", "old", "2026-06-02T09:00:00+00:00"),
];

const keys = (tiles: { key: string }[]) => tiles.map((t) => t.key);

describe("buildWallTiles", () => {
  it("puts nights newest first and each night's photos straight after its poster, oldest upload first", () => {
    expect(keys(buildWallTiles(EVENTS, PHOTOS, "both", TODAY))).toEqual([
      "poster-new",
      "photo-n1",
      "photo-n2",
      "poster-mid",
      "poster-old",
      "photo-o1",
    ]);
  });

  it("ties each photo tile to its own night", () => {
    const tiles = buildWallTiles(EVENTS, PHOTOS, "both", TODAY);
    const pairs = tiles.flatMap((t) => (t.kind === "photo" ? [[t.photo.id, t.event.id]] : []));
    expect(pairs).toEqual([
      ["n1", "new"],
      ["n2", "new"],
      ["o1", "old"],
    ]);
  });

  it("posters filter: posters only, still saying how many photos each night has", () => {
    const tiles = buildWallTiles(EVENTS, PHOTOS, "posters", TODAY);
    expect(keys(tiles)).toEqual(["poster-new", "poster-mid", "poster-old"]);
    expect(tiles.map((t) => (t.kind === "poster" ? t.photoCount : null))).toEqual([2, 0, 1]);
    expect(tiles.map((t) => (t.kind === "poster" ? t.invite : null))).toEqual([false, true, false]);
  });

  it("photos filter: photos only, in the same night order", () => {
    expect(keys(buildWallTiles(EVENTS, PHOTOS, "photos", TODAY))).toEqual([
      "photo-n1",
      "photo-n2",
      "photo-o1",
    ]);
  });

  it("counts a night's photos on its poster", () => {
    const tiles = buildWallTiles(EVENTS, PHOTOS, "both", TODAY);
    const counts = Object.fromEntries(
      tiles.flatMap((t) => (t.kind === "poster" ? [[t.event.id, t.photoCount]] : []))
    );
    expect(counts).toEqual({ new: 2, mid: 0, old: 1 });
  });

  it("leaves off a photo whose night is not on the wall", () => {
    const withOrphan = [...PHOTOS, photo("x1", "unmarked", "2026-12-01T10:00:00+00:00")];
    for (const filter of ["both", "posters", "photos"] as const) {
      expect(keys(buildWallTiles(EVENTS, withOrphan, filter, TODAY))).toEqual(
        keys(buildWallTiles(EVENTS, PHOTOS, filter, TODAY))
      );
    }
  });

  it("does not mutate what it is given", () => {
    const events = [...EVENTS];
    const photos = [...PHOTOS];
    buildWallTiles(events, photos, "both", TODAY);
    expect(events).toEqual(EVENTS);
    expect(photos).toEqual(PHOTOS);
  });

  it("is empty for a fan with no nights, whatever photos they have", () => {
    expect(buildWallTiles([], PHOTOS, "both", TODAY)).toEqual([]);
  });

  describe("invite", () => {
    const inviteFor = (date: string, photos: ReturnType<typeof photo>[] = [], today = TODAY) => {
      const [tile] = buildWallTiles([event("e", date)], photos, "both", today);
      return tile.kind === "poster" ? tile.invite : null;
    };

    it("asks on a recent past night with no photos", () => {
      expect(inviteFor("2026-12-09")).toBe(true);
    });

    it("does not ask on today's gig or a future one: the upload gate would refuse", () => {
      expect(inviteFor("2026-12-10")).toBe(false);
      expect(inviteFor("2026-12-11")).toBe(false);
    });

    it(`asks up to ${WALL_INVITE_DAYS} days back and no further`, () => {
      expect(WALL_INVITE_DAYS).toBe(30);
      expect(inviteFor("2026-11-10")).toBe(true); // 30 days before 10 Dec
      expect(inviteFor("2026-11-09")).toBe(false); // 31
    });

    it("counts the window across a month and year boundary", () => {
      expect(inviteFor("2026-12-03", [], "2027-01-02")).toBe(true); // 30
      expect(inviteFor("2026-12-02", [], "2027-01-02")).toBe(false); // 31
    });

    it("does not ask on a night that already has photos", () => {
      expect(inviteFor("2026-12-09", [photo("p", "e", "2026-12-09T23:00:00+00:00")])).toBe(false);
    });

    it("another night's photos do not silence the invitation", () => {
      expect(inviteFor("2026-12-09", [photo("p", "elsewhere", "2026-12-09T23:00:00+00:00")])).toBe(true);
    });

    it("compares calendar days when a timestamp is passed for either date", () => {
      expect(inviteFor("2026-12-09T22:00:00.000Z", [], "2026-12-10T00:30:00.000Z")).toBe(true);
      expect(inviteFor("2026-12-10T00:00:00.000Z", [], "2026-12-10T23:59:00.000Z")).toBe(false);
    });

    it("never asks when today is not a date", () => {
      expect(inviteFor("2026-12-09", [], "soon")).toBe(false);
    });
  });
});

describe("photoUrlsByEvent", () => {
  it("groups URLs by show, keeping the order given (newest upload first)", () => {
    expect(photoUrlsByEvent(PHOTOS)).toEqual({
      new: ["https://cdn.test/n2.jpg", "https://cdn.test/n1.jpg"],
      old: ["https://cdn.test/o1.jpg"],
    });
  });

  it("keeps photos from nights that are off the wall: the export draws them all", () => {
    expect(photoUrlsByEvent([photo("x1", "unmarked", "2026-12-01T10:00:00+00:00")])).toEqual({
      unmarked: ["https://cdn.test/x1.jpg"],
    });
  });

  it("takes only the newest `cap` photos", () => {
    expect(photoUrlsByEvent(PHOTOS, 2)).toEqual({
      new: ["https://cdn.test/n2.jpg", "https://cdn.test/n1.jpg"],
    });
  });

  it("skips a row with no URL", () => {
    expect(photoUrlsByEvent([{ eventId: "new", mediaUrl: "" }])).toEqual({});
  });
});

describe("playedNights", () => {
  const show = (id: string, date: string, over = {}) => ({ id, date, active: true, cancelled: false, ...over });

  it("keeps past shows only: tonight's gig isn't a memory yet", () => {
    const shows = [show("past", "2026-12-09"), show("tonight", TODAY), show("next", "2026-12-11")];
    expect(playedNights(shows, TODAY).map((s) => s.id)).toEqual(["past"]);
  });

  it("leaves out a show that was cancelled or taken down", () => {
    const shows = [
      show("cancelled", "2026-12-01", { cancelled: true }),
      show("hidden", "2026-12-01", { active: false }),
    ];
    expect(playedNights(shows, TODAY)).toEqual([]);
  });

  it("lists a show once when the artist both owns it and is tagged on it", () => {
    const shows = [show("a", "2026-12-01"), show("a", "2026-12-01")];
    expect(playedNights(shows, TODAY)).toHaveLength(1);
  });
});
