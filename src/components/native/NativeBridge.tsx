"use client";

import { useEffect } from "react";
import {
  isNativeApp,
  isNativeAuthCallback,
  restoreStatusBarOverlay,
} from "@/lib/native";
import { onPushTap } from "@/lib/push-client";
import { markNotificationsRead } from "@/app/(app)/notifications/actions";

// How long a tapped push waits for "mark as read" before opening its page.
const READ_WAIT_MS = 600;

// Native-shell wiring, mounted app-wide from the root layout so it's listening
// whichever screen a sign-in was started from. A complete no-op on the web.
//
// Three jobs:
//  1. OAuth return trip - the system browser (opened by startOAuth) redirects to
//     madgigz://auth-callback?code=...&role=...&next=... . We dismiss the browser
//     sheet and forward that query to the site's own /auth/callback inside the
//     webview, where the existing server route finishes the exchange and routes
//     the user. No auth logic is duplicated here.
//  2. Startup chrome - hide the splash once web content is up and set a light
//     status bar for the near-black canvas.
//  3. A tapped push notification - open what it is about (#253). Here rather
//     than in the signed-in shell, so it works from any page the app was left on.
export default function NativeBridge() {
  useEffect(() => {
    if (!isNativeApp()) return;
    // Mark the document as the native shell so globals.css can disable text
    // selection / the long-press callout app-wide (native feel). Scoped here so
    // the plain web/PWA is untouched. The main app is served remotely, so this
    // ships with a normal web deploy — no native rebuild needed.
    document.documentElement.classList.add("native-app");
    let removeListener: (() => void) | undefined;
    let removePushTap: (() => void) | undefined;

    void onPushTap(async (path, ids) => {
      // Tapping it is reading it, so the bell and the icon agree. Not worth
      // keeping anyone waiting for.
      await Promise.race([
        markNotificationsRead(ids).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, READ_WAIT_MS)),
      ]);
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = `${window.location.origin}${path}`;
    }).then((remove) => {
      removePushTap = remove;
    });

    (async () => {
      const { App } = await import("@capacitor/app");
      const { Browser } = await import("@capacitor/browser");
      const { SplashScreen } = await import("@capacitor/splash-screen");
      const { StatusBar, Style } = await import("@capacitor/status-bar");

      // Light content (white text) reads against the #0a0807 background. The
      // plugin names the style after the BACKGROUND: Style.Dark is light text,
      // Style.Light is dark text (which drew the clock black on black).
      // (Android status/nav-bar insets are handled natively in MainActivity so
      // they apply uniformly across every screen - see the WindowInsets padding
      // there; iOS uses env(safe-area-inset-*) in globals.css.)
      StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
      // Put the webview back under the status bar. It is only ever moved out
      // from under it for a trip to a Stripe-hosted page (navigateToStripe in
      // src/lib/native.ts, #241); every way back from one - success_url,
      // cancel_url, Stripe's own back arrow - is a full load of our own origin,
      // so restoring here covers the lot, abandoned checkouts included.
      void restoreStatusBarOverlay();
      SplashScreen.hide().catch(() => {});

      const sub = await App.addListener("appUrlOpen", ({ url }) => {
        // 1. OAuth return trip (the madgigz:// custom scheme, or the staging
        //    build's madgigz-staging://).
        if (isNativeAuthCallback(url)) {
          Browser.close().catch(() => {});
          const query = url.split("?")[1] ?? "";
          // A full document navigation is intentional: /auth/callback is a server
          // Route Handler that exchanges the code, sets the session cookie and
          // redirects onward - router.push() wouldn't hit it. So the lint rule
          // (meant for navigating between Next pages) doesn't apply here.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.href = `${window.location.origin}/auth/callback${
            query ? `?${query}` : ""
          }`;
          return;
        }

        // 2. madgigz://open — the marketing site's "Abrir MadGigz" button (via
        //    /open) fires this to foreground the installed app. No payload to
        //    process; just land on the feed, which is what "open the app" means.
        if (url.startsWith("madgigz://open")) {
          if (window.location.pathname !== "/feed") {
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination
            window.location.href = `${window.location.origin}/feed`;
          }
          return;
        }

        // 3. Universal / App Link into our own origin (#134): a tapped
        //    https://madgigz.app/event/... (or the old /e/<id>) or /profile/<name> link (and the
        //    AASA auth paths) opens the app here. The shell IS this origin, so
        //    route the webview to the link's path rather than leaving it on
        //    whatever screen it was on. Only same-origin links; anything else is
        //    left to the OS. Inert until Universal/App Links are actually
        //    configured (this listener only fires for https once the OS has
        //    verified the domain), so it's safe to ship ahead of the native work.
        try {
          const target = new URL(url);
          if (target.origin === window.location.origin) {
            const dest = target.pathname + target.search + target.hash;
            const current =
              window.location.pathname + window.location.search + window.location.hash;
            if (dest && dest !== current) {
              // eslint-disable-next-line @next/next/no-location-assign-relative-destination
              window.location.href = `${window.location.origin}${dest}`;
            }
          }
        } catch {
          // Not a parseable absolute URL - ignore and let the OS default apply.
        }
      });
      removeListener = () => sub.remove();
    })();

    return () => {
      removeListener?.();
      removePushTap?.();
    };
  }, []);

  return null;
}
