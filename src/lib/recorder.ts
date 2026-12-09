// In-app clip recording (#243). The camera and the recorder are browser APIs
// (getUserMedia + MediaRecorder); this file holds the decisions around them that
// can be tested without a camera.

/** Longest clip the in-app recorder takes before stopping itself. The recorder
 *  keeps the whole clip in memory until it stops, so this is a memory bound as
 *  much as a product one; a longer video can still come in through Upload. */
export const MAX_CLIP_SECONDS = 120;

/** ~45MB a minute: well under the 200MB direct-upload ceiling at the cap above,
 *  and Cloudflare Stream re-encodes whatever arrives anyway. */
export const CLIP_VIDEO_BITS_PER_SECOND = 6_000_000;

// MP4 first: it is the only container iOS records, and the one every phone's
// gallery understands. WebM is what older Chrome/Android WebViews offer instead;
// Stream takes both.
const RECORDER_MIME_TYPES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

/** The first container this browser's recorder supports, or null to let the
 *  browser pick its own default. */
export function pickRecorderMimeType(isSupported: (mimeType: string) => boolean): string | null {
  return RECORDER_MIME_TYPES.find((type) => isSupported(type)) ?? null;
}

/** A recorder reports "video/mp4;codecs=..." - a File wants the bare type. */
export function baseMimeType(mimeType: string | null | undefined): string {
  const base = (mimeType ?? "").split(";")[0].trim().toLowerCase();
  return base.startsWith("video/") ? base : "video/mp4";
}

/** "clip-20261209-172524.mp4" - the extension matters: the upload path falls
 *  back to it when a file's MIME type goes missing (see mediaTypeForFile). */
export function clipFileName(mimeType: string, now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const ext = baseMimeType(mimeType) === "video/webm" ? "webm" : "mp4";
  return `clip-${stamp}.${ext}`;
}

/** 7 → "0:07", 75 → "1:15". */
export function formatClipTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** A recorded clip can report no duration (WebM straight out of a recorder says
 *  Infinity), so the cover-frame slider falls back to how long we recorded for. */
export function usableDuration(reported: number, recordedSeconds: number): number {
  if (Number.isFinite(reported) && reported > 0) return reported;
  return Number.isFinite(recordedSeconds) && recordedSeconds > 0 ? recordedSeconds : 0;
}

/** Whether this browser can film inside the page at all. False means the flow
 *  hands off to the phone's own camera instead, as it did before. */
export function canRecordInApp(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined"
  );
}
