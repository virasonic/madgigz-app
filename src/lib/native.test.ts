import { beforeEach, describe, expect, it, vi } from "vitest";

// The point of these tests is the ORDER and the platform gate in
// navigateToStripe (#241): the webview must be moved out from under the status
// bar BEFORE the navigation starts, and only on iOS - a stray resize on the
// web or on Android (where MainActivity already insets the WebView) would move
// a layout that's already correct.

const getPlatform = vi.fn<() => string>(() => "web");
const setOverlaysWebView = vi.fn(async () => {});
const setBackgroundColor = vi.fn(async () => {});

vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform, isNativePlatform: () => getPlatform() !== "web" },
}));
vi.mock("@capacitor/status-bar", () => ({
  StatusBar: { setOverlaysWebView, setBackgroundColor },
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

// These tests run in the default node environment (no jsdom in the project),
// so `window` is stood up by hand - which also lets the href setter record
// what the code tried to navigate to instead of actually going there.
const navigations: string[] = [];
beforeEach(() => {
  navigations.length = 0;
  getPlatform.mockReturnValue("web");
  setOverlaysWebView.mockClear();
  setBackgroundColor.mockClear();
  (globalThis as { window?: unknown }).window = {
    location: {
      get href() {
        return "https://madgigz.app/";
      },
      set href(url: string) {
        navigations.push(url);
      },
    },
  };
});

const STRIPE_URL = "https://checkout.stripe.com/c/pay/cs_test_123";

describe("navigateToStripe", () => {
  it("navigates without touching the status bar on the web", async () => {
    const { navigateToStripe } = await import("@/lib/native");
    await navigateToStripe(STRIPE_URL);
    expect(navigations).toEqual([STRIPE_URL]);
    expect(setOverlaysWebView).not.toHaveBeenCalled();
  });

  it("leaves Android alone - MainActivity already insets the WebView", async () => {
    getPlatform.mockReturnValue("android");
    const { navigateToStripe } = await import("@/lib/native");
    await navigateToStripe(STRIPE_URL);
    expect(navigations).toEqual([STRIPE_URL]);
    expect(setOverlaysWebView).not.toHaveBeenCalled();
  });

  it("stops the iOS webview overlapping the status bar first, then navigates", async () => {
    getPlatform.mockReturnValue("ios");
    // Records when the navigation happened relative to the resize.
    setOverlaysWebView.mockImplementation(async () => {
      expect(navigations).toEqual([]);
    });
    const { navigateToStripe } = await import("@/lib/native");
    await navigateToStripe(STRIPE_URL);
    expect(setOverlaysWebView).toHaveBeenCalledWith({ overlay: false });
    expect(setBackgroundColor).toHaveBeenCalledWith({ color: "#0a0807" });
    expect(navigations).toEqual([STRIPE_URL]);
  });

  it("still pays when the status-bar plugin is unavailable", async () => {
    getPlatform.mockReturnValue("ios");
    setBackgroundColor.mockRejectedValueOnce(new Error("not implemented"));
    const { navigateToStripe } = await import("@/lib/native");
    await navigateToStripe(STRIPE_URL);
    expect(navigations).toEqual([STRIPE_URL]);
  });
});

describe("restoreStatusBarOverlay", () => {
  it("puts the iOS webview back under the status bar", async () => {
    getPlatform.mockReturnValue("ios");
    const { restoreStatusBarOverlay } = await import("@/lib/native");
    await restoreStatusBarOverlay();
    expect(setOverlaysWebView).toHaveBeenCalledWith({ overlay: true });
  });

  it("is a no-op off iOS, so a web page load can't throw here", async () => {
    const { restoreStatusBarOverlay } = await import("@/lib/native");
    await restoreStatusBarOverlay();
    expect(setOverlaysWebView).not.toHaveBeenCalled();
  });
});
