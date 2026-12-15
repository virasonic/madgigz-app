import { Capacitor } from "@capacitor/core";
import { APP_STORE_URL, PLAY_URL } from "@/lib/app-stores";
import { currentPlatform, type AppPlatform } from "@/lib/native";

// Telling people on an old build of the app that there is a new one (#251).
//
// The app is a shell around the live site, so a web deploy reaches every
// installed build at once - including ones that lack something the new web code
// needs compiled in. Two separate questions, answered separately:
//
//  - "Is there a newer version to get?"  latestBuild() - a number we set on
//    Vercel once a release can actually be downloaded.
//  - "Can THIS build do it without crashing?"  shellCanFilm() - asked of the
//    build itself, so it is right even if nobody remembered to set the number.

export function storeUrlFor(platform: AppPlatform): string {
  return platform === "android" ? PLAY_URL : APP_STORE_URL;
}

/** How long "Not now" keeps the popup away before it asks again. */
export const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

const SNOOZE_KEY = "madgigz_update_snooze";

function parseBuild(value: string | undefined): number | null {
  const n = Number(value?.trim() || NaN);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * The newest build in this platform's store, or null when we haven't said -
 * which is the resting state, and means no popup. Apple and Google release at
 * different hours, hence one number each. It is the build number (iOS
 * CURRENT_PROJECT_VERSION, Android versionCode), not the "1.2" people see.
 */
export function latestBuild(platform: AppPlatform): number | null {
  // Written out in full: Next only inlines a NEXT_PUBLIC_ name it can see.
  if (platform === "ios") return parseBuild(process.env.NEXT_PUBLIC_APP_LATEST_BUILD_IOS);
  if (platform === "android") return parseBuild(process.env.NEXT_PUBLIC_APP_LATEST_BUILD_ANDROID);
  return null;
}

/** True only when both numbers are known and the installed one is behind. */
export function isOutdated(installed: string | undefined, latest: number | null): boolean {
  const have = parseBuild(installed);
  return have !== null && latest !== null && have < latest;
}

/**
 * Whether a stored "Not now" still holds. Tied to the build it was said about,
 * so the next release asks afresh.
 */
export function isSnoozed(stored: string | null, latest: number, now: number): boolean {
  const [build, at] = (stored ?? "").split(":").map(Number);
  // A clock that has been moved back would otherwise snooze it for ever.
  return build === latest && at <= now && now - at < SNOOZE_MS;
}

export function readSnooze(): string | null {
  try {
    return window.localStorage.getItem(SNOOZE_KEY);
  } catch {
    return null;
  }
}

export function snoozeUpdate(latest: number): void {
  try {
    window.localStorage.setItem(SNOOZE_KEY, `${latest}:${Date.now()}`);
  } catch {
    /* blocked storage - it just asks again next time */
  }
}

/**
 * Whether filming is safe in this build. iOS kills an app outright for touching
 * the microphone without a usage string in its Info.plist, and the store builds
 * up to 1.2 (3) have none - so there the post flow must not open at all (#243).
 *
 * The string can't be read from the web, so this asks for the LibraryPicker
 * plugin, which first shipped in the same build. Only iOS is asked: an Android
 * build without the microphone permission just refuses, and the flow falls back
 * to the phone's own camera.
 */
export function shellCanFilm(): boolean {
  return currentPlatform() !== "ios" || Capacitor.isPluginAvailable("LibraryPicker");
}
