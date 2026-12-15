import { Capacitor } from "@capacitor/core";
import { registerPushDevice, unregisterPushDevice } from "@/app/(app)/push-actions";
import { currentPlatform } from "@/lib/native";

// The phone's half of push notifications (#253). Everything here is safe to
// call anywhere: in a browser, on Android, or in an app build from before the
// plugin existed, the status is simply "unsupported".

/**
 * - unsupported: no push here (browser, Android for now, an older app build)
 * - prompt:      never asked. iOS shows its own question ONCE, ever, so we only
 *                trigger it from a button the person pressed.
 * - denied:      refused, or switched off in iPhone Settings. Only Settings can
 *                undo it.
 * - on / off:    allowed by iOS, and wanted / not wanted on this phone
 */
export type PushStatus = "unsupported" | "prompt" | "denied" | "on" | "off";

const OFF_KEY = "mgz_push_off";
const REGISTERED_KEY = "mgz_push_device";
// Re-register daily even if nothing changed: it keeps last_seen_at honest and
// heals a row the sender dropped.
const REFRESH_MS = 24 * 60 * 60 * 1000;

interface Registered {
  token: string;
  userId: string;
  locale: string;
  at: number;
}

// iOS only. On Android the plugin is in the app too, but calling register()
// there before the project has a google-services.json (Firebase) crashes the
// app outright - so this is the switch to flip once it does.
function supported(): boolean {
  return currentPlatform() === "ios" && Capacitor.isPluginAvailable("PushNotifications");
}

// Hands back the MODULE, never the plugin itself. A Capacitor plugin is a proxy
// that answers to any method name, so returning it from an async function makes
// `await` mistake it for a promise and call a native "then()" that isn't there.
const loadPlugin = () => import("@capacitor/push-notifications");

function readRegistered(): Registered | null {
  try {
    return JSON.parse(localStorage.getItem(REGISTERED_KEY) ?? "null") as Registered | null;
  } catch {
    return null;
  }
}

export async function pushStatus(): Promise<PushStatus> {
  if (!supported()) return "unsupported";
  try {
    const { receive } = await (await loadPlugin()).PushNotifications.checkPermissions();
    if (receive === "denied") return "denied";
    if (receive !== "granted") return "prompt";
    return localStorage.getItem(OFF_KEY) ? "off" : "on";
  } catch {
    return "unsupported";
  }
}

const TOKEN_TIMEOUT_MS = 15_000;
let pendingToken: Promise<string> | null = null;

// iOS answers register() through an event rather than a return value. One
// request at a time, remembered for as long as this page lives.
function deviceToken(): Promise<string> {
  pendingToken ??= (async () => {
    const { PushNotifications: push } = await loadPlugin();
    let settle: { resolve: (token: string) => void; reject: (err: Error) => void };
    const token = new Promise<string>((resolve, reject) => {
      settle = { resolve, reject };
    });
    const timer = setTimeout(() => settle.reject(new Error("timed out")), TOKEN_TIMEOUT_MS);
    const listeners = await Promise.all([
      push.addListener("registration", ({ value }) => settle.resolve(value)),
      push.addListener("registrationError", ({ error }) => settle.reject(new Error(error))),
    ]);
    try {
      await push.register();
      return await token;
    } finally {
      clearTimeout(timer);
      listeners.forEach((l) => void l.remove());
    }
  })().catch((err) => {
    pendingToken = null;
    throw err;
  });
  return pendingToken;
}

/**
 * Makes sure this phone is registered to this person, in this language. Cheap to
 * call on every page load: it only reaches the server when something changed or
 * a day has passed. Returns whether the phone is registered.
 */
export async function syncPush(userId: string, locale: string): Promise<boolean> {
  if ((await pushStatus()) !== "on") return false;
  try {
    const token = await deviceToken();
    const last = readRegistered();
    if (
      last?.token === token &&
      last.userId === userId &&
      last.locale === locale &&
      Date.now() - last.at < REFRESH_MS
    ) {
      return true;
    }
    const { App } = await import("@capacitor/app");
    const { id: appId } = await App.getInfo();
    const { ok } = await registerPushDevice({ token, appId, locale });
    if (ok) {
      const row: Registered = { token, userId, locale, at: Date.now() };
      localStorage.setItem(REGISTERED_KEY, JSON.stringify(row));
    }
    return ok;
  } catch (err) {
    console.warn("push registration failed:", err);
    return false;
  }
}

/** The button. Asks iOS if it has never been asked, then registers. */
export async function turnOnPush(
  userId: string,
  locale: string
): Promise<{ status: PushStatus; failed: boolean }> {
  if (!supported()) return { status: "unsupported", failed: false };
  try {
    const { receive } = await (await loadPlugin()).PushNotifications.requestPermissions();
    if (receive !== "granted") return { status: "denied", failed: false };
    localStorage.removeItem(OFF_KEY);
    if (await syncPush(userId, locale)) return { status: "on", failed: false };
  } catch (err) {
    console.warn("turning push on failed:", err);
  }
  // Allowed, but the phone isn't registered. Say so rather than showing a
  // switch that is on while nothing will ever arrive.
  localStorage.setItem(OFF_KEY, "1");
  return { status: await pushStatus(), failed: true };
}

export async function turnOffPush(): Promise<void> {
  localStorage.setItem(OFF_KEY, "1");
  await forgetPushDevice();
}

const SIGN_OUT_WAIT_MS = 2_000;

/**
 * Stops pushes to this phone. Must run when somebody signs out, or their
 * notifications keep landing on a phone that may now be someone else's. Never
 * throws and never holds a sign-out up for long.
 */
export async function forgetPushDevice(): Promise<void> {
  const last = readRegistered();
  if (!last) return;
  localStorage.removeItem(REGISTERED_KEY);
  await Promise.race([
    unregisterPushDevice(last.token).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, SIGN_OUT_WAIT_MS)),
  ]);
  await clearDeliveredPushes();
}

/** Empties the lock screen of our pushes and takes the number off the icon. */
export async function clearDeliveredPushes(): Promise<void> {
  if (!supported()) return;
  try {
    await (await loadPlugin()).PushNotifications.removeAllDeliveredNotifications();
  } catch {
    // The plugin refuses until iOS has answered register(); nothing to clear
    // then either.
  }
}

/** iPhone Settings, on MadGigz's own page. `app-settings:` is Apple's URL for it. */
export function openPhoneSettings(): void {
  window.location.href = "app-settings:";
}

/** Calls back with the in-app path and the notification ids of a tapped push. */
export async function onPushTap(
  handler: (path: string, ids: string[]) => void
): Promise<() => void> {
  if (!supported()) return () => {};
  const { PushNotifications: push } = await loadPlugin();
  // Retained by the plugin until somebody listens, so a tap that launched the
  // app is still here when the page finally loads.
  const sub = await push.addListener("pushNotificationActionPerformed", ({ notification }) => {
    const { path, ids } = (notification.data ?? {}) as { path?: unknown; ids?: unknown };
    handler(
      // Paths on this site only: "//host" is another site.
      typeof path === "string" && /^\/(?!\/)/.test(path) ? path : "/notifications",
      Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []
    );
  });
  return () => void sub.remove();
}
