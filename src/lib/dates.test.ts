import { describe, expect, it } from "vitest";
import { groupEventsByDay, movesDateIntoPast, todayInMadrid, weekendRange } from "./dates";

describe("todayInMadrid", () => {
  it("uses the Madrid calendar day, not UTC", () => {
    // 23:30 UTC on 31 Dec is already 1 Jan in Madrid (UTC+1 in winter).
    expect(todayInMadrid(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    expect(todayInMadrid(new Date("2026-07-10T12:00:00Z"))).toBe("2026-07-10");
  });
});

describe("movesDateIntoPast", () => {
  const now = new Date("2026-11-13T12:00:00Z");

  it("blocks moving a show to a past date", () => {
    expect(movesDateIntoPast("2026-12-01", "2026-11-05", now)).toBe(true);
  });

  it("allows today, the future, and re-saving an unchanged past date", () => {
    expect(movesDateIntoPast("2026-12-01", "2026-11-13", now)).toBe(false);
    expect(movesDateIntoPast("2026-12-01", "2027-01-15", now)).toBe(false);
    expect(movesDateIntoPast("2026-10-01", "2026-10-01", now)).toBe(false);
  });
});

describe("weekendRange", () => {
  it("points a weekday at the coming Friday to Sunday", () => {
    expect(weekendRange("2026-12-02")).toEqual(["2026-12-04", "2026-12-06"]); // Wednesday
    expect(weekendRange("2026-11-30")).toEqual(["2026-12-04", "2026-12-06"]); // Monday
    expect(weekendRange("2026-12-03")).toEqual(["2026-12-04", "2026-12-06"]); // Thursday
  });

  it("starts today once the weekend is under way", () => {
    expect(weekendRange("2026-12-04")).toEqual(["2026-12-04", "2026-12-06"]); // Friday
    expect(weekendRange("2026-12-05")).toEqual(["2026-12-05", "2026-12-06"]); // Saturday
    expect(weekendRange("2026-12-06")).toEqual(["2026-12-06", "2026-12-06"]); // Sunday
  });

  it("crosses a month boundary", () => {
    expect(weekendRange("2026-12-30")).toEqual(["2027-01-01", "2027-01-03"]);
  });
});

describe("groupEventsByDay", () => {
  it("buckets by day in date order and keeps input order inside a day", () => {
    const groups = groupEventsByDay(
      [
        { id: "c", date: "2026-12-05" },
        { id: "a", date: "2026-12-04" },
        { id: "b", date: "2026-12-04" },
      ],
      "en-GB"
    );
    expect(groups.map(([day]) => day)).toEqual(["Friday 4 December", "Saturday 5 December"]);
    expect(groups[0][1].map((e) => e.id)).toEqual(["a", "b"]);
  });
});
