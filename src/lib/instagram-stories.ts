import { registerPlugin } from "@capacitor/core";

// JS half of the local Capacitor plugin in native/instagram-stories (#228).
// There is no web implementation on purpose: on the plain web the poster wall
// goes through the share sheet / download in poster-wall-export.ts, and
// registerPlugin's default rejects every call with UNIMPLEMENTED, which the
// callers treat as "not available" - the same code an installed native build
// that predates the plugin returns.

interface InstagramStoriesPlugin {
  /** Whether Instagram is installed (and, on iOS, queryable via LSApplicationQueriesSchemes). */
  isAvailable(): Promise<{ value: boolean }>;
  /**
   * Opens Instagram's Stories composer with the image at `path` (a file URI as
   * written by @capacitor/filesystem) as the background. Resolves once Instagram
   * has taken it; Instagram never reports whether the story was then posted.
   * Rejects with code UNAVAILABLE when Instagram is missing, INVALID for a bad
   * argument, FAILED when the hand-off itself fails.
   */
  shareToStory(options: { path: string; sourceApplication: string }): Promise<{ value: boolean }>;
}

export const InstagramStories = registerPlugin<InstagramStoriesPlugin>("InstagramStories");

/**
 * The Meta (Facebook) app id Instagram requires as `source_application`. Set
 * NEXT_PUBLIC_META_APP_ID on Vercel; until it is, the Stories option simply
 * stays hidden. Read at call time and never thrown on, per CLAUDE.md.
 */
export function metaAppId(): string | null {
  const id = process.env.NEXT_PUBLIC_META_APP_ID?.trim();
  return id ? id : null;
}
