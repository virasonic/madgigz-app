// #249: a fan photo must be the fan's own upload. uploadContentMedia puts it in
// the public event-media bucket under fan-photos/<user id>/, so a valid URL is
// this project's own storage origin + that path - nothing else.
//
// This is the friendly-error mirror of the real control, which is the
// fan_photos_guard trigger (addendum_075). The anon key ships in the bundle, so
// a check that only lives here is not one. Keep the two in step: same marker,
// same folder, same file-name alphabet.

const MARKER = "/storage/v1/object/public/event-media/";

// What uploadEventMedia can produce: `${Date.now()}-${name}` with everything
// outside [a-zA-Z0-9.-] replaced by "_". No slash, query string or fragment.
const FILE_NAME = /^[A-Za-z0-9._-]+$/;

/**
 * True when `mediaUrl` is a public event-media URL on this project's own
 * storage origin, inside `userId`'s fan-photos folder. `supabaseUrl` is
 * NEXT_PUBLIC_SUPABASE_URL - the same value the browser client builds the
 * public URL from, so a real upload always passes. A missing or malformed
 * `supabaseUrl` fails closed.
 */
export function isOwnFanPhotoUrl(
  mediaUrl: string,
  userId: string,
  supabaseUrl: string | undefined
): boolean {
  if (!supabaseUrl || !userId) return false;
  let origin: string;
  try {
    origin = new URL(supabaseUrl).origin;
  } catch {
    return false;
  }
  // Compared as a plain string prefix, exactly as the trigger does: parsing
  // mediaUrl would normalise things ("ours@evil.example", odd ports) that the
  // database compares literally.
  const prefix = `${origin}${MARKER}fan-photos/${userId}/`;
  if (!mediaUrl.startsWith(prefix)) return false;
  return FILE_NAME.test(mediaUrl.slice(prefix.length));
}
