import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What matters here is that silence is the default: a wrong answer either nags
// everyone to fetch a version that isn't in the store, or lets an old iPhone
// build open the camera flow and crash.

const getPlatform = vi.fn<() => string>(() => "web");
const isPluginAvailable = vi.fn<(name: string) => boolean>(() => false);

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform,
    isPluginAvailable,
    isNativePlatform: () => getPlatform() !== "web",
  },
  registerPlugin: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

const { isOutdated, isSnoozed, latestBuild, shellCanFilm, SNOOZE_MS } = await import(
  "@/lib/app-update"
);

beforeEach(() => {
  getPlatform.mockReturnValue("web");
  isPluginAvailable.mockReturnValue(false);
});
afterEach(() => vi.unstubAllEnvs());

describe("latestBuild", () => {
  it("is unknown until the number is set, and for anything that isn't one", () => {
    for (const value of ["", "  ", "1.3", "abc", "0", "-4"]) {
      vi.stubEnv("NEXT_PUBLIC_APP_LATEST_BUILD_IOS", value);
      expect(latestBuild("ios")).toBeNull();
    }
  });

  it("keeps the two stores apart, and a browser out of it", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_LATEST_BUILD_IOS", "4");
    vi.stubEnv("NEXT_PUBLIC_APP_LATEST_BUILD_ANDROID", "6");
    expect(latestBuild("ios")).toBe(4);
    expect(latestBuild("android")).toBe(6);
    expect(latestBuild("web")).toBeNull();
  });
});

describe("isOutdated", () => {
  it("is true only for an older build", () => {
    expect(isOutdated("3", 4)).toBe(true);
    expect(isOutdated("4", 4)).toBe(false);
    expect(isOutdated("5", 4)).toBe(false);
    // As numbers, not as text.
    expect(isOutdated("9", 10)).toBe(true);
  });

  it("says nothing when either side is unknown", () => {
    expect(isOutdated("3", null)).toBe(false);
    expect(isOutdated(undefined, 4)).toBe(false);
    expect(isOutdated("", 4)).toBe(false);
  });
});

describe("isSnoozed", () => {
  const now = 1_800_000_000_000;

  it("holds for the snooze period, then asks again", () => {
    expect(isSnoozed(`4:${now - 1000}`, 4, now)).toBe(true);
    expect(isSnoozed(`4:${now - SNOOZE_MS}`, 4, now)).toBe(false);
  });

  it("does not carry over to the next release", () => {
    expect(isSnoozed(`4:${now}`, 5, now)).toBe(false);
  });

  it("ignores nothing stored, rubbish, and a date in the future", () => {
    expect(isSnoozed(null, 4, now)).toBe(false);
    expect(isSnoozed("rubbish", 4, now)).toBe(false);
    expect(isSnoozed(`4:${now + 60_000}`, 4, now)).toBe(false);
  });
});

describe("shellCanFilm", () => {
  it("refuses an iPhone build from before the microphone string", () => {
    getPlatform.mockReturnValue("ios");
    expect(shellCanFilm()).toBe(false);
    isPluginAvailable.mockImplementation((name) => name === "LibraryPicker");
    expect(shellCanFilm()).toBe(true);
  });

  it("never gets in the way in a browser or on Android", () => {
    expect(shellCanFilm()).toBe(true);
    getPlatform.mockReturnValue("android");
    expect(shellCanFilm()).toBe(true);
  });
});
