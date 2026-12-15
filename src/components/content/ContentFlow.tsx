"use client";

import { ChangeEvent, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { uploadContentMedia, type ContentUpload } from "@/lib/content-upload";
import { setStreamThumbnail } from "@/app/(app)/feed/stream-actions";
import { maxBytesForMediaType, mediaTypeForFile } from "@/lib/media";
import { canRecordInApp, usableDuration } from "@/lib/recorder";
import { setNativeLibraryPicker } from "@/lib/native";
import { shortEventDate, todayInMadrid } from "@/lib/dates";
import { EventItem } from "@/lib/types";
import { useT } from "@/lib/i18n/LocaleProvider";
import { shellCanFilm } from "@/lib/app-update";
import UpdateAppSheet from "@/components/native/UpdateAppSheet";
import InAppCamera from "./InAppCamera";

interface ContentFlowProps {
  shows: EventItem[];
  artistName: string;
  onClose: () => void;
  onPosted: () => void;
}

type MediaType = "image" | "video";
type UploadState = "idle" | "uploading" | "done" | "error";

/**
 * The door to the post flow. An iPhone build too old to film crashes the moment
 * the camera starts, so there it offers the update instead (#251). Checked here,
 * not at the "+", so no future way in can forget it.
 */
export default function ContentFlow(props: ContentFlowProps) {
  const { t } = useT();
  const [canFilm] = useState(() => shellCanFilm());
  if (canFilm) return <PostFlow {...props} />;
  return (
    <UpdateAppSheet
      title={t("appUpdate.postTitle")}
      body={t("appUpdate.postBody")}
      onClose={props.onClose}
    />
  );
}

/**
 * The capture-first post flow (#243). Three full-screen steps — Create (record
 * or upload), Preview (loop + pick a video cover frame), Details (caption + tag
 * the gig) — replacing the old show-first AddContentModal.
 *
 * Two deliberate shapes, agreed up front:
 *  - The gig is tagged at the END (required to post), not picked first, so the
 *    flow opens straight into the camera like a reel.
 *  - "Instant post": the upload starts when the user commits (Preview → Details),
 *    runs in the background while they caption and tag, and Post gates on the tag
 *    being set, NOT on the upload finishing. It's kicked off on that commit — not
 *    on capture — so an abandoned clip never burns a daily Stream upload slot.
 *
 * The Create step films in the app (InAppCamera) wherever the browser can; where
 * it can't - or the camera is refused - it falls back to the phone's own camera
 * through a capture input, which is how the flow first shipped.
 *
 * Only shows that haven't happened yet can be tagged: For You drops a reel once
 * its gig is past, so tagging an old show posted into a void (Vir, 9 Dec 2026).
 *
 * Built decoupled from its entry point: today the feed "+", later reusable for
 * fans (upload-only).
 */
function PostFlow({ shows, artistName, onClose, onPosted }: ContentFlowProps) {
  const { t, locale } = useT();
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Madrid's "today", not UTC's: it is never earlier than the date the feed
  // compares against, so anything offered here is something the feed will show.
  const [today] = useState(() => todayInMadrid());
  const postable = shows.filter((show) => show.date >= today);

  const [inAppCapable] = useState(() => canRecordInApp());
  const [cameraFailed, setCameraFailed] = useState(false);
  // How long an in-app take ran; the recorded file may not carry a duration.
  const [clipSeconds, setClipSeconds] = useState(0);

  const [file, setFile] = useState<File | null>(null);
  const [mediaType, setMediaType] = useState<MediaType | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [coverPct, setCoverPct] = useState(0);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);

  const [caption, setCaption] = useState("");
  const [taggedId, setTaggedId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const [uploadState, setUploadState] = useState<UploadState>("idle");
  const [uploadPct, setUploadPct] = useState(0);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const recordInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const uploadRef = useRef<Promise<ContentUpload> | null>(null);
  const userIdRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const tagged = postable.find((s) => s.id === taggedId) ?? null;

  // In the iOS app, have Upload open the Photos picker itself rather than the
  // system's "Photo Library / Take Photo or Video / Choose File" menu. The shell
  // applies this to every file input while it is on, so it is on only when
  // Upload is the one file input in play - i.e. while the in-app camera is doing
  // the recording. In the fallback, where Record is a file input too, each
  // button sets it for itself as the finger goes down (see their handlers).
  const filmingInApp = inAppCapable && !cameraFailed;
  useEffect(() => {
    setNativeLibraryPicker(filmingInApp);
    return () => setNativeLibraryPicker(false);
  }, [filmingInApp]);

  // ---- step 1: capture ----
  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    event.target.value = ""; // allow re-picking the same file after a retake
    if (selected) acceptFile(selected, 0);
  }

  // One way in for every source - the in-app camera, the phone's camera and the
  // library - so the checks and the hand-off to Preview can't drift apart.
  function acceptFile(selected: File, recordedSeconds: number) {
    const mt = mediaTypeForFile(selected);
    if (!mt) {
      setError(t("addContent.errorChooseMedia"));
      return;
    }
    const cap = maxBytesForMediaType(mt);
    if (selected.size > cap) {
      setError(t("addContent.errorTooLarge", { mb: Math.round(cap / (1024 * 1024)) }));
      return;
    }

    setError(undefined);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const url = URL.createObjectURL(selected);
    setFile(selected);
    setMediaType(mt);
    setPreviewUrl(url);
    setCoverUrl(mt === "image" ? url : null);
    setCoverPct(0);
    setClipSeconds(recordedSeconds);
    setPlaying(false);
    setStep(2);
  }

  function retake() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    // Going back from Details leaves an upload of the OLD clip running. Forget
    // it, or the next clip would never upload and Post would publish the old
    // one under the new preview. (The orphan finishes unused; its callbacks are
    // ignored because they no longer match uploadRef.)
    uploadRef.current = null;
    setUploadState("idle");
    setUploadPct(0);
    setFile(null);
    setMediaType(null);
    setPreviewUrl(null);
    setCoverUrl(null);
    setStep(1);
  }

  // ---- step 2: preview + cover frame ----
  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
  }

  function onScrub(event: ChangeEvent<HTMLInputElement>) {
    const pct = Number(event.target.value);
    setCoverPct(pct);
    const v = videoRef.current;
    const duration = v ? usableDuration(v.duration, clipSeconds) : 0;
    if (v && duration) {
      v.pause();
      setPlaying(false);
      v.currentTime = (pct / 100) * duration;
    }
  }

  // Grab the chosen frame as a still, so the Details step shows the real cover
  // rather than a live-looping clip. Same-origin blob, so the canvas isn't tainted.
  function captureCoverStill(): Promise<string | null> {
    return new Promise((resolve) => {
      const v = videoRef.current;
      const duration = v ? usableDuration(v.duration, clipSeconds) : 0;
      if (!v || !duration) {
        resolve(null);
        return;
      }
      const canvas = document.createElement("canvas");
      canvas.width = v.videoWidth || 720;
      canvas.height = v.videoHeight || 1280;
      let settled = false;
      const onSeeked = () => {
        if (settled) return;
        settled = true;
        clearTimeout(giveUp);
        v.removeEventListener("seeked", onSeeked);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        try {
          resolve(canvas.toDataURL("image/jpeg", 0.7));
        } catch {
          resolve(null);
        }
      };
      v.addEventListener("seeked", onSeeked);
      // A clip that won't seek (some freshly-recorded files) must not strand the
      // person on Preview: take whatever frame is showing and move on.
      const giveUp = setTimeout(onSeeked, 1500);
      v.currentTime = (coverPct / 100) * duration;
    });
  }

  async function goToDetails() {
    if (mediaType === "video") {
      const still = await captureCoverStill();
      if (still) setCoverUrl(still);
    }
    startUpload();
    setStep(3);
  }

  // ---- background upload (starts on the commit into step 3) ----
  function startUpload() {
    if (uploadRef.current || !file || !mediaType) return;
    setUploadState("uploading");
    setUploadPct(0);
    const supabase = createClient();
    // Only the upload that is still the current one may touch the progress UI.
    const isCurrent = () => uploadRef.current === run;
    const run: Promise<ContentUpload> = (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("not-signed-in");
      userIdRef.current = user.id;
      const media = await uploadContentMedia(supabase, file, mediaType, `content/${user.id}`, (f) => {
        if (isCurrent()) setUploadPct(Math.round(f * 100));
      });
      return media;
    })();
    uploadRef.current = run;
    run
      .then(() => {
        if (!isCurrent()) return;
        setUploadState("done");
        setUploadPct(100);
      })
      .catch(() => {
        if (isCurrent()) setUploadState("error");
      });
  }

  // ---- step 3: post ----
  async function handlePost() {
    if (!tagged) {
      setError(t("addContent.errorTagGig"));
      setSheetOpen(true);
      return;
    }
    if (!file || !mediaType) return;
    if (!uploadRef.current) startUpload();

    setPosting(true);
    setError(undefined);

    let media: ContentUpload;
    try {
      media = await uploadRef.current!;
    } catch (err) {
      setPosting(false);
      if (err instanceof Error && err.message === "not-signed-in") {
        setError(t("addContent.errorSignedIn"));
      } else {
        setUploadState("error");
        setError(t("addContent.errorUpload"));
      }
      return;
    }

    const supabase = createClient();
    const userId =
      userIdRef.current ?? (await supabase.auth.getUser()).data.user?.id ?? null;
    if (!userId) {
      setPosting(false);
      setError(t("addContent.errorSignedIn"));
      return;
    }

    const { error: insertError } = await supabase.from("content_posts").insert({
      event_id: tagged.id,
      artist_id: userId,
      artist_name: artistName,
      show_title: tagged.title,
      caption: caption.trim(),
      media_url: media.mediaUrl,
      media_type: mediaType,
      ...(media.streamUid ? { stream_uid: media.streamUid } : {}),
    });

    if (insertError) {
      setPosting(false);
      setError(insertError.message);
      return;
    }

    // Apply the chosen cover frame to the Stream video (best-effort; the auto
    // thumbnail stands if it fails). Post is already committed — don't block on it.
    if (media.streamUid && mediaType === "video") {
      void setStreamThumbnail(media.streamUid, coverPct / 100);
    }

    setPosting(false);
    onPosted();
    onClose();
  }

  const uploadLabel =
    uploadState === "done"
      ? t("addContent.uploaded")
      : uploadState === "uploading"
        ? t("addContent.uploadingPercent", { pct: uploadPct })
        : uploadState === "error"
          ? t("addContent.errorUpload")
          : "";

  const postLabel = posting
    ? uploadState === "done"
      ? t("addContent.posting")
      : t("addContent.finishing")
    : t("addContent.post");

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background text-foreground">
      {/* Always mounted (not inside step 1) so the native camera/picker round-trip
          can't unmount the input and drop its change event on iOS (#243). Visually
          hidden rather than display:none, which some iOS WebViews won't .click(). */}
      <input
        ref={recordInputRef}
        type="file"
        accept="video/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleFileChange}
      />
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/*,video/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleFileChange}
      />
      {postable.length === 0 ? (
        <EmptyNoShows
          message={t(shows.length === 0 ? "addContent.noShows" : "addContent.noUpcomingShows")}
          close={t("common.close")}
          onClose={onClose}
        />
      ) : (
        <div className="relative flex-1 overflow-hidden">
          {/* ============ STEP 1 — CREATE ============ */}
          {step === 1 && (
            <section className="absolute inset-0 flex flex-col">
              {inAppCapable && !cameraFailed ? (
                <InAppCamera
                  onClip={acceptFile}
                  onUnavailable={() => setCameraFailed(true)}
                  onUpload={() => uploadInputRef.current?.click()}
                  onClose={onClose}
                />
              ) : (
              <div className="relative flex-1 overflow-hidden bg-gradient-to-b from-[#1b0f0b] via-[#120b14] to-black">
                <Spotlights />
                <TopBar title={t("addContent.newPost")} onLeft={onClose} leftLabel={t("common.close")} leftIcon="x" />

                <div className="absolute inset-x-0 bottom-36 z-20 text-center">
                  <span className="mb-2 inline-flex items-center gap-2 rounded-full bg-black/50 px-3 py-1.5 text-xs text-muted">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" /> {t("addContent.cameraChip")}
                  </span>
                  <p className="px-10 text-sm text-foreground/90 drop-shadow">{t("addContent.recordHint")}</p>
                </div>

                <div className="absolute inset-x-0 bottom-0 z-20 flex items-center justify-between px-8 pb-8">
                  <button
                    type="button"
                    onPointerDown={() => setNativeLibraryPicker(true)}
                    onClick={() => uploadInputRef.current?.click()}
                    className="flex w-16 flex-col items-center gap-1.5 text-[11px] text-foreground"
                  >
                    <span className="grid h-12 w-12 place-items-center rounded-2xl border border-white/15 bg-gradient-to-br from-primary-dark to-primary text-lg">
                      ⬆
                    </span>
                    {t("addContent.uploadLibrary")}
                  </button>

                  <button
                    type="button"
                    aria-label={t("addContent.record")}
                    onPointerDown={() => setNativeLibraryPicker(false)}
                    onClick={() => recordInputRef.current?.click()}
                    className="grid h-20 w-20 place-items-center rounded-full border-4 border-white/90 active:scale-95"
                  >
                    <span className="h-14 w-14 rounded-full bg-primary" />
                  </button>

                  <span className="w-16" />
                </div>
              </div>
              )}

              {error && <ErrorToast message={error} />}
            </section>
          )}

          {/* ============ STEP 2 — PREVIEW ============ */}
          {step === 2 && (
            <section className="absolute inset-0 flex flex-col bg-black">
              <div className="relative flex-1 overflow-hidden">
                {mediaType === "video" ? (
                  <video
                    ref={videoRef}
                    // The fragment makes iOS paint the opening frame of a clip
                    // picked from the library, which otherwise sits there as a
                    // black screen with a play button. NOT for a clip filmed in
                    // the app: with it, a recording previewed as a black screen
                    // on a real iPhone (9 Dec 2026) even after pressing play.
                    // Most likely because the fragment is a seek and a fresh
                    // recording can't seek; the simulator doesn't reproduce it.
                    src={previewUrl ? (clipSeconds > 0 ? previewUrl : `${previewUrl}#t=0.001`) : undefined}
                    preload={clipSeconds > 0 ? undefined : "auto"}
                    className="h-full w-full object-contain"
                    // Sound on: this is the check before posting, and a clip you
                    // can't hear is half a check. Playback only ever starts from
                    // a tap, so no browser's autoplay rule gets in the way.
                    playsInline
                    loop
                    onClick={togglePlay}
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- local blob preview only
                  <img src={previewUrl ?? ""} alt={t("addContent.previewTitle")} className="h-full w-full object-contain" />
                )}

                <TopBar title={t("addContent.previewTitle")} onLeft={retake} leftLabel={t("addContent.retake")} leftIcon="back" />

                {mediaType === "video" && !playing && (
                  <button
                    type="button"
                    aria-label={t("addContent.previewTitle")}
                    onClick={togglePlay}
                    className="absolute left-1/2 top-1/2 z-20 grid h-16 w-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/30 bg-black/40 text-2xl text-white backdrop-blur"
                  >
                    ▶
                  </button>
                )}

                {mediaType === "video" && (
                  <div className="absolute inset-x-0 bottom-24 z-20 px-4">
                    <div className="mb-2 flex items-center justify-between text-[11px] uppercase tracking-wide text-foreground/90">
                      <span className="font-heading">{t("addContent.coverLabel")}</span>
                      <span className="normal-case tracking-normal text-muted">{t("addContent.coverHint")}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={coverPct}
                      onChange={onScrub}
                      aria-label={t("addContent.coverLabel")}
                      className="w-full accent-primary-bright"
                    />
                  </div>
                )}

                <div className="absolute inset-x-0 bottom-0 z-20 flex justify-end px-4 pb-6">
                  <button
                    type="button"
                    onClick={goToDetails}
                    className="rounded-full bg-primary px-6 py-3 font-heading text-sm text-foreground"
                  >
                    {t("addContent.next")} ›
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* ============ STEP 3 — DETAILS ============ */}
          {step === 3 && (
            <section className="absolute inset-0 flex flex-col bg-background">
              <TopBarSolid title={t("addContent.newPost")} onLeft={() => setStep(2)} leftLabel={t("addContent.retake")} />

              <div className="flex-1 overflow-y-auto px-4 pt-20">
                <div className="flex gap-3.5">
                  <div className="relative h-28 w-20 shrink-0 overflow-hidden rounded-xl border border-muted/20 bg-surface">
                    {coverUrl && (
                      // eslint-disable-next-line @next/next/no-img-element -- local cover still
                      <img src={coverUrl} alt={t("addContent.coverLabel")} className="h-full w-full object-cover" />
                    )}
                  </div>
                  <textarea
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    placeholder={t("addContent.captionNight")}
                    className="min-h-28 flex-1 resize-none bg-transparent text-[15px] leading-relaxed text-foreground placeholder:text-muted/60 focus:outline-none"
                  />
                </div>

                <div className="my-4 h-px bg-muted/15" />

                <button
                  type="button"
                  onClick={() => setSheetOpen(true)}
                  className={`mb-2.5 flex w-full items-center gap-3 rounded-2xl border p-3.5 text-left ${
                    tagged ? "border-accent/30 bg-accent/10" : "border-muted/20 bg-surface"
                  }`}
                >
                  <span className={`w-7 text-center text-lg ${tagged ? "text-accent" : ""}`}>🎫</span>
                  <span className="flex-1">
                    <span className="block text-sm font-semibold">{tagged ? tagged.title : t("addContent.tagGig")}</span>
                    <span className="mt-0.5 block text-xs text-muted">
                      {tagged ? `${tagged.venue} · ${shortEventDate(tagged.date, locale)}` : t("addContent.tagGigSub")}
                    </span>
                  </span>
                  <span className="text-xs font-semibold text-primary-bright">{tagged ? "✓" : t("addContent.required")}</span>
                  <span className="text-muted">›</span>
                </button>

                {uploadLabel && (
                  <div className="flex items-center gap-2.5 px-1 py-2 text-xs text-muted">
                    <span>{uploadState === "done" ? "✓" : "↑"}</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface">
                      <span
                        className={`block h-full rounded-full ${uploadState === "done" ? "bg-accent" : "bg-primary-bright"}`}
                        style={{ width: `${uploadState === "done" ? 100 : uploadPct}%` }}
                      />
                    </span>
                    <span className="whitespace-nowrap">{uploadLabel}</span>
                  </div>
                )}

                {error && <p className="mt-2 text-sm text-danger">{error}</p>}
              </div>

              <div className="border-t border-muted/15 bg-background px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3.5">
                <button
                  type="button"
                  onClick={handlePost}
                  disabled={posting || !tagged}
                  className={`w-full rounded-2xl py-4 font-heading font-semibold text-lg uppercase ${
                    tagged && !posting ? "bg-primary text-foreground" : "bg-surface text-muted"
                  }`}
                >
                  {postLabel}
                </button>
              </div>

              {/* gig picker sheet */}
              {sheetOpen && (
                <>
                  <button
                    type="button"
                    aria-label={t("common.close")}
                    onClick={() => setSheetOpen(false)}
                    className="absolute inset-0 z-30 cursor-default bg-black/60"
                  />
                  <div className="absolute inset-x-0 bottom-0 z-40 max-h-[78%] overflow-hidden rounded-t-3xl border-t border-muted/15 bg-surface">
                    <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-muted/30" />
                    <h3 className="px-5 py-3 text-base font-semibold">{t("addContent.tagSheetTitle")}</h3>
                    <div className="max-h-[60vh] overflow-y-auto px-3 pb-6">
                      {postable.map((show) => (
                        <button
                          key={show.id}
                          type="button"
                          onClick={() => {
                            setTaggedId(show.id);
                            setSheetOpen(false);
                          }}
                          className="flex w-full items-center gap-3 rounded-2xl p-2.5 text-left active:bg-background"
                        >
                          <span className="h-14 w-11 shrink-0 rounded-lg bg-gradient-to-br from-primary-dark to-primary" />
                          <span className="flex-1">
                            <span className="block text-sm font-semibold">{show.title}</span>
                            <span className="mt-0.5 block text-xs text-muted">{show.venue}</span>
                          </span>
                          <span className="whitespace-nowrap text-xs font-semibold text-primary-bright">{shortEventDate(show.date, locale)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function TopBar({
  title,
  onLeft,
  leftLabel,
  leftIcon,
}: {
  title: string;
  onLeft: () => void;
  leftLabel: string;
  leftIcon: "x" | "back";
}) {
  return (
    <div className="absolute inset-x-0 top-0 z-30 flex items-center justify-between px-4 pb-3 pt-[calc(2.75rem+env(safe-area-inset-top))]">
      <button
        type="button"
        aria-label={leftLabel}
        onClick={onLeft}
        className="grid h-9 w-9 place-items-center rounded-full bg-black/40 text-lg text-foreground backdrop-blur active:scale-95"
      >
        {leftIcon === "x" ? "✕" : "‹"}
      </button>
      <span className="text-sm font-semibold">{title}</span>
      <span className="w-9" />
    </div>
  );
}

function TopBarSolid({ title, onLeft, leftLabel }: { title: string; onLeft: () => void; leftLabel: string }) {
  return (
    <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-background to-transparent px-4 pb-4 pt-[calc(2.75rem+env(safe-area-inset-top))]">
      <button
        type="button"
        aria-label={leftLabel}
        onClick={onLeft}
        className="grid h-9 w-9 place-items-center rounded-full bg-surface text-lg text-foreground active:scale-95"
      >
        ‹
      </button>
      <span className="text-sm font-semibold">{title}</span>
      <span className="w-9" />
    </div>
  );
}

function Spotlights() {
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <radialGradient id="cf-spot" cx="50%" cy="18%" r="60%">
          <stop offset="0%" stopColor="#e06b17" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#e06b17" stopOpacity="0" />
        </radialGradient>
      </defs>
      <polygon points="150,0 240,0 340,520 50,520" fill="url(#cf-spot)" />
    </svg>
  );
}

function ErrorToast({ message }: { message: string }) {
  return (
    <div className="absolute inset-x-6 bottom-28 z-30 rounded-xl bg-danger/90 px-4 py-2.5 text-center text-sm text-foreground">
      {message}
    </div>
  );
}

function EmptyNoShows({ message, close, onClose }: { message: string; close: string; onClose: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 px-10 text-center">
      <p className="text-sm text-muted">{message}</p>
      <button type="button" onClick={onClose} className="rounded-full bg-surface px-6 py-3 text-sm text-foreground">
        {close}
      </button>
    </div>
  );
}
