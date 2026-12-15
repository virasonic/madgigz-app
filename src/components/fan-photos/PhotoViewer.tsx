"use client";

import Link from "next/link";
import { createPortal } from "react-dom";
import { useT } from "@/lib/i18n/LocaleProvider";
import type { FanPhoto } from "@/lib/fan-photos";

// Full-screen view of one fan photo (#195): the image, its byline, and the
// public DSA report form for anything that shouldn't be there. Deleting is the
// owner's and is wired by the caller. A screen that shows photos away from
// their show (the Memories wall) passes eventHref to offer the way back to it.
export default function PhotoViewer({
  photo,
  onClose,
  onDelete,
  onHide,
  eventHref,
}: {
  photo: FanPhoto;
  onClose: () => void;
  onDelete?: () => void;
  /** Organiser only: take an approved photo off the public pages. */
  onHide?: () => void;
  /** In-app link to the photo's show (inAppEventPath). Omit on the show itself. */
  eventHref?: string;
}) {
  const { t } = useT();
  // Portalled to <body>: on a phone the gig page is drawn inside the app
  // shell's overlay (its own stacking context), and a viewer left in there was
  // painted under the bottom tab bar, which hid Delete and Report. Only ever
  // rendered after a tap, so document exists.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/95"
      onClick={onClose}
      role="dialog"
      aria-label={photo.eventTitle ?? t("fanPhotos.title")}
    >
      <div className="flex items-center justify-between p-4 pt-safe-page">
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-surface text-foreground"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </button>
        {photo.user && (
          <Link
            href={`/profile/${photo.user.username}`}
            onClick={(e) => e.stopPropagation()}
            className="font-heading text-sm text-foreground"
          >
            {t("fanPhotos.byline", { username: photo.user.username })}
          </Link>
        )}
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- Supabase Storage URL, free aspect */}
        <img src={photo.mediaUrl} alt="" className="max-h-full max-w-full rounded-xl object-contain" />
      </div>
      <div className="flex items-center justify-between gap-4 p-4 pb-safe">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          {eventHref && (
            <Link
              href={eventHref}
              onClick={(e) => {
                e.stopPropagation();
                // The show opens as an overlay on the screen underneath, which
                // stays mounted - left open, this viewer would sit on top of it.
                onClose();
              }}
              className="text-xs font-heading text-accent"
            >
              {t("profile.wallOpenNight")}
            </Link>
          )}
          <Link
            href="/report-content"
            onClick={(e) => e.stopPropagation()}
            className="text-xs text-muted underline"
          >
            {t("fanPhotos.report")}
          </Link>
        </div>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="rounded-full border border-danger/40 px-4 py-1.5 text-xs font-heading text-danger"
          >
            {t("fanPhotos.delete")}
          </button>
        )}
        {onHide && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onHide();
            }}
            className="rounded-full border border-muted/40 px-4 py-1.5 text-xs font-heading text-foreground"
          >
            {t("fanPhotos.hide")}
          </button>
        )}
      </div>
    </div>,
    document.body
  );
}
