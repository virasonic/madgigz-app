"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { uploadContentMedia } from "@/lib/content-upload";
import { MAX_CONTENT_FILE_BYTES, mediaTypeForFile } from "@/lib/media";
import { useT } from "@/lib/i18n/LocaleProvider";
import { FAN_PHOTO_LIMIT, type FanPhoto } from "@/lib/fan-photos";
import { addFanPhoto, deleteFanPhoto } from "@/app/(app)/profile/fan-photo-actions";
import { takeMyNightFocus } from "@/lib/my-night-focus";
import PhotoViewer from "./PhotoViewer";

// "Your night" on a past show the visitor attended (#195): their own photos in
// any status - the artist's approval only gates the public surfaces - and the
// add tile up to the cap. The one place a fan uploads photos from; the page
// mounts it once and moves it with CSS, so there is never a second file input.
// Uploads go through uploadContentMedia, the one shared media path.
export default function MyNightPhotos({
  eventId,
  eventTitle,
  photos,
  userId,
  hasWall,
  className = "",
}: {
  eventId: string;
  /** Which gig this is, for the line under the eyebrow. */
  eventTitle: string;
  /** The visitor's own photos on this show, any status. */
  photos: FanPhoto[];
  userId: string;
  /** Only a fan has a Memories wall; an organiser who was there adds photos without one. */
  hasWall: boolean;
  /** Placement on the page; the event page owns where this block sits. */
  className?: string;
}) {
  const { t } = useT();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const [open, setOpen] = useState<FanPhoto | null>(null);
  const [progress, setProgress] = useState<{ n: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // "Added to your Memories wall": set at the end of a batch that landed at
  // least one photo cleanly, dropped as soon as the next upload starts or
  // anything goes wrong, so it never sits beside an error.
  const [addedToWall, setAddedToWall] = useState(false);

  const left = FAN_PHOTO_LIMIT - photos.length;

  // Tapping "Were you here?" further down the page is what makes this block
  // exist, and on a phone it appears at the very top, out of sight. The toggle
  // leaves a note; the block that mounts because of it brings itself into view.
  useEffect(() => {
    if (takeMyNightFocus(eventId)) {
      sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [eventId]);

  async function handleFiles(list: FileList | null) {
    if (!list) return;
    const files = Array.from(list).slice(0, Math.max(0, left));
    if (files.length === 0) return;
    setError(null);
    setAddedToWall(false);
    let added = 0;
    let failed = false;
    const supabase = createClient();
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (mediaTypeForFile(file) !== "image") {
        setError(t("fanPhotos.notImage"));
        failed = true;
        continue;
      }
      if (file.size > MAX_CONTENT_FILE_BYTES) {
        setError(t("fanPhotos.tooBig"));
        failed = true;
        continue;
      }
      setProgress({ n: i + 1, total: files.length });
      try {
        const { mediaUrl } = await uploadContentMedia(supabase, file, "image", `fan-photos/${userId}`);
        if (!mediaUrl) throw new Error("no url");
        const r = await addFanPhoto(eventId, mediaUrl);
        if (!r.ok) {
          setError(
            r.error === "limit"
              ? t("fanPhotos.limitReached")
              : r.error === "not_attended"
                ? t("fanPhotos.notAttended")
                : t("fanPhotos.uploadFailed")
          );
          failed = true;
          break;
        }
        added++;
      } catch {
        setError(t("fanPhotos.uploadFailed"));
        failed = true;
        break;
      }
    }
    setProgress(null);
    setAddedToWall(added > 0 && !failed);
    if (inputRef.current) inputRef.current.value = "";
    router.refresh();
  }

  async function handleDelete(photo: FanPhoto) {
    setOpen(null);
    // The photo the line was about may be the one going.
    setAddedToWall(false);
    // A request that never reaches the server rejects rather than returning
    // { ok: false }; either way the photo is still there.
    let ok = false;
    try {
      ok = (await deleteFanPhoto(photo.id, eventId)).ok;
    } catch {
      ok = false;
    }
    if (!ok) setError(t("fanPhotos.deleteFailed"));
    router.refresh();
  }

  const statusLabel: Record<FanPhoto["status"], string> = {
    pending: t("fanPhotos.pending"),
    approved: t("fanPhotos.approved"),
    hidden: t("fanPhotos.hidden"),
  };

  const plus = (size: number) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );

  return (
    <section ref={sectionRef} className={`scroll-mt-20 ${className}`}>
      <h2 className="font-heading text-xs uppercase tracking-wide text-accent">{t("fanPhotos.yourNight")}</h2>
      {/* On a phone this block sits above the poster and the title, so it has
          to say which night it is; from lg the title is right beside it. */}
      <p className="font-display mt-1 truncate text-xl text-foreground lg:hidden">{eventTitle}</p>
      <p className="mb-2 mt-1 font-heading text-sm uppercase tracking-wide text-muted">
        {t("fanPhotos.yours", { count: photos.length, limit: FAN_PHOTO_LIMIT })}
      </p>

      <div className="grid grid-cols-3 gap-2">
        {photos.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setOpen(p)}
            className="relative aspect-[3/4] overflow-hidden rounded-xl bg-surface"
            aria-label={statusLabel[p.status]}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- Supabase Storage URL */}
            <img src={p.mediaUrl} alt="" className={`h-full w-full object-cover ${p.status === "hidden" ? "opacity-40" : ""}`} />
            <span className="absolute inset-x-1.5 bottom-1.5 truncate rounded-full bg-background/85 px-2 py-0.5 text-center text-[10px] font-heading text-foreground">
              {statusLabel[p.status]}
            </span>
          </button>
        ))}
        {left > 0 &&
          (photos.length === 0 ? (
            // Nothing added yet: an empty row of one small tile reads as "no
            // photos", not as an invitation. The whole width says what to do.
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={progress !== null}
              className="col-span-3 flex min-h-40 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-muted/40 px-6 py-6 text-center font-heading text-sm text-foreground disabled:opacity-60"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-raised text-accent">
                {plus(24)}
              </span>
              {progress ? t("fanPhotos.uploading", { n: progress.n, total: progress.total }) : t("fanPhotos.addFirst")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={progress !== null}
              className="flex aspect-[3/4] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-muted/40 text-xs font-heading text-muted disabled:opacity-60"
            >
              {plus(24)}
              {progress ? t("fanPhotos.uploading", { n: progress.n, total: progress.total }) : t("fanPhotos.addMore", { left })}
            </button>
          ))}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />
      <p className="mt-2 text-xs leading-relaxed text-muted">
        {t(hasWall ? "fanPhotos.rule" : "fanPhotos.ruleNoWall", { limit: FAN_PHOTO_LIMIT })}
      </p>
      {addedToWall && hasWall && (
        <p className="mt-1 text-xs text-foreground" role="status">
          {t("fanPhotos.addedToWall")}{" "}
          <Link href="/recuerdos" className="text-accent hover:underline">
            {t("fanPhotos.seeWall")}
          </Link>
        </p>
      )}
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}

      {open && (
        <PhotoViewer photo={open} onClose={() => setOpen(null)} onDelete={() => handleDelete(open)} />
      )}
    </section>
  );
}
