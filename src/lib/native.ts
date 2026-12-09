import { Capacitor, registerPlugin } from "@capacitor/core";
import { createClient } from "@/lib/supabase/client";

/** True only inside the Capacitor native shell (iOS), false on the plain web. */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

export type AppPlatform = "ios" | "android" | "web";

/** Which shell is running: the iOS app, the Android app, or a browser. */
export function currentPlatform(): AppPlatform {
  const p = Capacitor.getPlatform();
  return p === "ios" || p === "android" ? p : "web";
}

// The custom URL scheme the native app registers (Info.plist CFBundleURLTypes,
// MGZ_URL_SCHEME in the Xcode project). The exact `<scheme>://auth-callback`
// string must ALSO be allow-listed in Supabase -> Auth -> URL Configuration ->
// Redirect URLs, or the round trip lands nowhere.
//
// Two schemes because there are two apps: the real one, and the "MGZ Staging"
// build (bundle id ending `.staging`, docs/staging.md) that installs next to it.
// If both claimed `madgigz://`, iOS would pick which one a finished sign-in
// opens - so the staging build has its own, and each asks to come back to itself.
const NATIVE_SCHEME = "madgigz";
const NATIVE_STAGING_SCHEME = "madgigz-staging";
const AUTH_CALLBACK = "auth-callback";

/** The OAuth return address for THIS install: the staging build's or the real app's. */
async function nativeAuthRedirect(): Promise<string> {
  let scheme = NATIVE_SCHEME;
  try {
    const { App } = await import("@capacitor/app");
    const { id } = await App.getInfo();
    if (id.endsWith(".staging")) scheme = NATIVE_STAGING_SCHEME;
  } catch {
    // Can't ask the shell who it is: assume the real app, which is what every
    // install was before the staging build existed.
  }
  return `${scheme}://${AUTH_CALLBACK}`;
}

/** True when `url` is the OAuth return deep link, for either build's scheme. */
export function isNativeAuthCallback(url: string): boolean {
  return (
    url.startsWith(`${NATIVE_SCHEME}://${AUTH_CALLBACK}`) ||
    url.startsWith(`${NATIVE_STAGING_SCHEME}://${AUTH_CALLBACK}`)
  );
}

type OAuthProvider = "google" | "apple";

/**
 * Starts a social sign-in, branching on where we're running.
 *
 * Web: unchanged - a full-page redirect to the provider that returns to
 * /auth/callback.
 *
 * Native: a WKWebView can't render Google's consent page - Google refuses
 * embedded webviews with `disallowed_useragent`. So the consent step is opened
 * in the system browser (ASWebAuthenticationSession) and the provider redirects
 * to our custom-scheme deep link. `NativeBridge` catches that link and forwards
 * it to the real /auth/callback INSIDE the webview, where the existing server
 * route exchanges the code - the PKCE verifier cookie was written here, in the
 * same webview, so it's present for the exchange - and does all the post-login
 * routing. That's why the native path can reuse the web callback wholesale
 * instead of re-implementing the profile checks.
 *
 * Returns null once the flow has started, or a message to surface on failure.
 */
export async function startOAuth(
  provider: OAuthProvider,
  webRedirectTo: string,
  query: string
): Promise<string | null> {
  const supabase = createClient();

  if (!isNativeApp()) {
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: webRedirectTo },
    });
    return error ? error.message : null;
  }

  const base = await nativeAuthRedirect();
  const redirectTo = query ? `${base}?${query}` : base;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { skipBrowserRedirect: true, redirectTo },
  });
  if (error || !data?.url) return error?.message ?? "Couldn't start sign-in.";

  const { Browser } = await import("@capacitor/browser");
  await Browser.open({ url: data.url });
  return null;
}

/**
 * Opens an off-origin URL - an external ticketing site (Entradium, DICE...), and
 * anywhere else we deliberately want to leave the app's own origin.
 *
 * Web: a normal new tab, exactly as before.
 *
 * Native: an in-app browser sheet (SFSafariViewController) so the fan stays
 * inside MadGigz rather than being thrown out to Safari - and that sheet carries
 * its own "open in Safari" button, so the full external browser is still one tap
 * away. Stripe is deliberately NOT routed through here: it uses
 * server.allowNavigation (capacitor.config.ts) so checkout runs in the main
 * webview and returns to the app on its own.
 */
export async function openExternal(url: string): Promise<void> {
  if (!isNativeApp()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  const { Browser } = await import("@capacitor/browser");
  await Browser.open({ url });
}

// The app's canvas colour, used for the strip the status bar sits on while the
// webview is inset (below).
const STATUS_BAR_BACKGROUND = "#0a0807";

/**
 * Navigates the MAIN webview to a Stripe-hosted page (Checkout, Connect
 * onboarding) - i.e. somewhere we deliberately stay inside the app rather than
 * handing off to a browser sheet (see `openExternal` and the
 * server.allowNavigation note in capacitor.config.ts).
 *
 * Why this isn't just `location.href =`: on iOS the WKWebView is full-bleed, so
 * the page paints *under* the status bar / notch, and MadGigz's own screens pad
 * for that with env(safe-area-inset-top). Stripe's pages don't - they're built
 * for a browser that always has chrome above them - so Checkout's back arrow
 * lands under the clock and can't be tapped (#241). There's no injecting CSS
 * into a cross-origin page, so instead we stop the webview overlapping the
 * status bar for the duration of the trip: `setOverlaysWebView(false)` shifts
 * the whole webview down natively, and Stripe's header comes with it.
 *
 * Android needs none of this - MainActivity already insets the WebView itself,
 * so every page it loads is below the system bars - and the plain web has real
 * browser chrome. Both go straight to the navigation.
 *
 * Restoring is deliberately NOT done here: the return trip is a full page load
 * of our own origin (success_url / cancel_url / Stripe's own back), which
 * remounts `NativeBridge` - and that's where overlay mode is put back, so an
 * abandoned checkout can't strand the app in the inset layout either.
 */
export async function navigateToStripe(url: string): Promise<void> {
  if (currentPlatform() === "ios") {
    try {
      const { StatusBar } = await import("@capacitor/status-bar");
      await StatusBar.setBackgroundColor({ color: STATUS_BAR_BACKGROUND });
      await StatusBar.setOverlaysWebView({ overlay: false });
    } catch {
      // Never block a payment on the chrome: worst case the back arrow is where
      // it was before.
    }
  }
  window.location.href = url;
}

/** Puts the webview back under the status bar after `navigateToStripe`. */
export async function restoreStatusBarOverlay(): Promise<void> {
  if (currentPlatform() !== "ios") return;
  try {
    const { StatusBar } = await import("@capacitor/status-bar");
    await StatusBar.setOverlaysWebView({ overlay: true });
  } catch {
    /* no-op */
  }
}

// The app-local plugin in ios/App/App/LibraryPicker.swift (#243). While it is
// on, a file input opens the Photos picker directly instead of iOS's
// "Photo Library / Take Photo or Video / Choose File" menu.
interface LibraryPickerPlugin {
  setEnabled(options: { enabled: boolean }): Promise<{ supported: boolean }>;
}
// Registered on first use, not at module scope: this file is imported on every
// screen, and nothing but the post flow ever needs the plugin.
let libraryPicker: LibraryPickerPlugin | null = null;

/**
 * Ask the iOS shell to answer file inputs with the Photos picker (true) or to
 * go back to the system menu (false). It applies to EVERY file input while on -
 * the shell isn't told which kind of file an input wants - so turn it on only
 * around an input that means "from my library", and off again after.
 *
 * Fire-and-forget, and safe everywhere: a no-op in a browser and on Android, and
 * an app build from before the plugin existed (or an iOS older than 18.4) just
 * keeps the system menu.
 */
export function setNativeLibraryPicker(enabled: boolean): void {
  if (Capacitor.getPlatform() !== "ios") return;
  try {
    libraryPicker ??= registerPlugin<LibraryPickerPlugin>("LibraryPicker");
    libraryPicker.setEnabled({ enabled }).catch(() => {});
  } catch {
    // Plugin not in this build.
  }
}
