// The staging access-code gate (#244): one shared code, typed into a page, that
// lets someone into a Preview deployment. Shared by the middleware (which
// enforces it) and the /staging-access page (which collects the code).
//
// It replaces #227's HTTP Basic prompt. That worked in a browser, but the
// native shell is a webview, and a webview shows no prompt for a 401 - the
// "MGZ Staging" app just got a blank page. A real page with a field works
// everywhere, and it's also what a phone keyboard can actually type into.
//
// Like its predecessor this is a convenience gate over test data, not a
// security boundary: the real protection on the staging database is RLS,
// exactly as on prod. An eight-digit code can be guessed by a patient script.

export const STAGING_ACCESS_PATH = "/staging-access";
export const STAGING_ACCESS_COOKIE = "mgz_staging_access";
/** How long a phone or browser stays let in before it's asked again. */
export const STAGING_ACCESS_MAX_AGE_SECONDS = 60 * 60 * 24 * 90;

type Env = Record<string, string | undefined>;

/**
 * The code this deployment asks for, or null when it asks for nothing.
 *
 * Gated ONLY when VERCEL_ENV === "preview": production and local dev are never
 * gated, whatever else is set - so a code scoped to "All Environments" by
 * mistake can't put a lock on the live site.
 *
 * STAGING_SHARED_PASSWORD is #227's variable. It's still honoured as the code
 * so that deploying this never leaves staging open: until STAGING_ACCESS_CODE is
 * set, the old password simply becomes what you type into the new page.
 */
export function stagingAccessCode(env: Env = process.env): string | null {
  if (env.VERCEL_ENV !== "preview") return null;
  const code = (env.STAGING_ACCESS_CODE || env.STAGING_SHARED_PASSWORD || "").trim();
  return code || null;
}

/**
 * What the cookie holds once the code has been entered: a hash of the code, not
 * the code. Stateless - the middleware recomputes it and compares - and changing
 * the code signs everyone out. Web Crypto, so it runs in the middleware too.
 */
export async function stagingAccessToken(code: string): Promise<string> {
  const bytes = new TextEncoder().encode(`mgz-staging-access:${code}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compares two tokens without stopping at the first differing character. */
export function tokensEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Where to send someone after the code: the page they were trying to reach, as
 * long as it is a path on this site. Anything else - another host, a
 * protocol-relative `//evil.example`, the gate itself - becomes "/".
 */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  if (next === STAGING_ACCESS_PATH || next.startsWith(`${STAGING_ACCESS_PATH}?`)) return "/";
  return next;
}
