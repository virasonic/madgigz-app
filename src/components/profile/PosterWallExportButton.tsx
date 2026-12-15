"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { logPosterWallExport } from "@/app/(app)/profile/attendance-actions";
import { useT } from "@/lib/i18n/LocaleProvider";
import {
  canShareToInstagramStories,
  renderNightStory,
  renderPosterWall,
  renderTimelineStory,
  savePosterWall,
  sharePosterWall,
  sharePosterWallToStories,
  type StoryCopy,
  type WallFormat,
} from "@/lib/poster-wall-export";
import { useDragToDismiss } from "@/components/ui/useDragToDismiss";
import type { EventItem } from "@/lib/types";

// "Share my wall" (#228): tapping opens a sheet - a live preview of the real
// exported image, a format picker (the three "slide" designs), and the choice
// of handing it to the share sheet or saving it. It used to render and
// share/download in a single tap, which on a laptop just dropped a file in
// Downloads with no preview and no choice (Vir, 20 Nov).
//
// Three formats, all 9:16, matching the approved mockup:
//   wall     - the poster collage (toggle to weave your own photos in)
//   timeline - the latest month's gigs as a timeline
//   night    - the most recent night spotlit with its own photos
// The preview is the REAL exported image, re-rendered when anything changes, so
// what you see is exactly what leaves.
//
// In the native apps, when Instagram is installed and the Meta app id is set,
// a third action leads: "Instagram Stories" hands the image straight to the
// Stories composer (native/instagram-stories); "Share…" keeps the OS sheet.

type Note = "unsupported" | "failed" | "storiesFailed" | null;
type WallContent = "posters" | "both" | "photos";
const FILENAME = "madgigz-wall.jpg";

const FORMATS: { key: WallFormat; labelKey: string }[] = [
  { key: "wall", labelKey: "profile.wallFormatWall" },
  { key: "timeline", labelKey: "profile.wallFormatTimeline" },
  { key: "night", labelKey: "profile.wallFormatNight" },
];

// The Wall can draw just posters, posters woven with the fan's photos, or just
// the photos (Vir, 20 Nov). The lib needs no change: pass no posters, or no
// photos, for the two ends.
const WALL_CONTENTS: { key: WallContent; labelKey: string }[] = [
  { key: "posters", labelKey: "profile.wallContentPosters" },
  { key: "both", labelKey: "profile.wallContentBoth" },
  { key: "photos", labelKey: "profile.wallContentPhotos" },
];

// Which wall is being shared: the nights someone went to, or (an artist's) the
// nights they played. Same three designs; only the words on the image differ.
const COPY = {
  went: {
    title: "profile.wallImageTitle",
    countOne: "profile.wallImageCountOne",
    count: "profile.wallImageCount",
    nightPhotos: "profile.wallNightPhotos",
  },
  played: {
    title: "profile.wallPlayedTitle",
    countOne: "profile.wallPlayedCountOne",
    count: "profile.wallPlayedCount",
    nightPhotos: "profile.wallPlayedNightPhotos",
  },
} as const;

export default function PosterWallExportButton({
  wall,
  events,
  photosByEvent,
}: {
  wall: keyof typeof COPY;
  events: EventItem[];
  /**
   * The wall's photo URLs by show: the sharer's own in any status (one awaiting
   * approval is still their memory) and, on an artist's "I played" wall, the
   * crowd's approved ones. The page has already read them for the wall; pass a
   * stable object, since a new identity re-renders the preview.
   */
  photosByEvent: Record<string, string[]>;
}) {
  const { t, locale } = useT();
  const copyKeys = COPY[wall];
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<WallFormat>("wall");
  const [wallContent, setWallContent] = useState<WallContent>("both");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [stories, setStories] = useState(false);
  const urlRef = useRef<string | null>(null);
  const { handleProps, sheetStyle } = useDragToDismiss(() => setOpen(false));

  const count = events.length;
  const allPhotos = useMemo(() => Object.values(photosByEvent).flat(), [photosByEvent]);

  // Newest first, as the profile shows them, and reused by every format.
  const ordered = useMemo(() => [...events].sort((a, b) => b.date.localeCompare(a.date)), [events]);

  // Dates render en-GB in both locales by design; month names are prose, so
  // they follow the viewer's locale.
  const formatDate = useMemo(() => {
    const fmt = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" });
    return (d: string) => fmt.format(new Date(`${d}T00:00:00`)).toUpperCase();
  }, []);
  const monthName = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale === "es" ? "es-ES" : "en-GB", { month: "long" });
    return (d: string) => {
      const m = fmt.format(new Date(`${d}T00:00:00`));
      return m.charAt(0).toUpperCase() + m.slice(1);
    };
  }, [locale]);

  // Render (or re-render) the preview whenever the sheet is open and the inputs
  // change. previewUrl === null while open means "rendering".
  useEffect(() => {
    if (!open) return;
    let active = true;
    const run = async () => {
      const footer = t("profile.wallImageFooter");
      let out: Blob | null = null;
      try {
        if (format === "timeline") {
          const latest = ordered[0]?.date.slice(0, 7);
          const monthEvents = latest ? ordered.filter((e) => e.date.slice(0, 7) === latest) : [];
          const copy: StoryCopy = {
            title: t("profile.wallTimelineTitle"),
            subtitle: t("profile.wallTimelineSub", {
              month: latest ? monthName(`${latest}-01`) : "",
              count: monthEvents.length,
            }),
            footer,
          };
          const rows = monthEvents.map((e) => ({
            posterUrl: e.image,
            dateLabel: formatDate(e.date),
            title: e.title,
            venue: e.venue ?? "",
            photoUrl: photosByEvent[e.id]?.[0] ?? null,
          }));
          out = await renderTimelineStory(copy, rows);
        } else if (format === "night") {
          const night = ordered.find((e) => (photosByEvent[e.id]?.length ?? 0) > 0) ?? ordered.find((e) => e.image) ?? ordered[0];
          if (night) {
            const copy: StoryCopy = {
              title: t("profile.wallNightTitle"),
              subtitle: t("profile.wallNightSub"),
              footer,
            };
            out = await renderNightStory(
              copy,
              {
                posterUrl: night.image,
                eyebrow: t("profile.wallNightEyebrow"),
                title: night.title,
                dateVenue: `${formatDate(night.date)} · ${night.venue ?? ""}`,
              },
              photosByEvent[night.id] ?? [],
              t(copyKeys.nightPhotos)
            );
          }
        } else {
          const copy: StoryCopy = {
            title: t(copyKeys.title),
            subtitle: count === 1 ? t(copyKeys.countOne) : t(copyKeys.count, { count }),
            footer,
          };
          const posterArg = wallContent === "photos" ? [] : ordered;
          const photoArg = wallContent === "posters" ? [] : allPhotos;
          out = await renderPosterWall(posterArg, copy, { photos: photoArg });
        }
      } catch {
        out = null;
      }
      if (!active) return;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      if (out) {
        const url = URL.createObjectURL(out);
        urlRef.current = url;
        setBlob(out);
        setPreviewUrl(url);
      } else {
        urlRef.current = null;
        setBlob(null);
        setNote("failed");
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [open, format, wallContent, photosByEvent, allPhotos, ordered, count, formatDate, monthName, copyKeys, t]);

  // Offer the direct Instagram route only where it can work (native app, app id
  // set, Instagram installed); anything else keeps the two-button sheet.
  useEffect(() => {
    let cancelled = false;
    void canShareToInstagramStories().then((ok) => {
      if (!cancelled && ok) setStories(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Revoke the last preview URL when the component goes away.
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    []
  );

  function clearPreview() {
    setBlob(null);
    setPreviewUrl(null);
  }

  function openSheet() {
    setNote(null);
    clearPreview();
    setOpen(true);
  }

  function pickFormat(next: WallFormat) {
    if (next === format) return;
    setNote(null);
    setFormat(next);
    clearPreview();
  }

  function pickWallContent(next: WallContent) {
    if (next === wallContent) return;
    setWallContent(next);
    clearPreview();
  }

  function finish(outcome: Awaited<ReturnType<typeof sharePosterWall>>) {
    if (outcome === "shared" || outcome === "downloaded") {
      void logPosterWallExport(count); // fire and forget; never blocks the share
      setOpen(false);
    } else if (outcome === "unsupported") {
      setNote("unsupported");
    } else if (outcome === "failed") {
      setNote("failed");
    }
    // "cancelled" leaves the sheet as it is - the fan backed out on purpose.
  }

  async function onShare() {
    if (!blob) return;
    setNote(null);
    finish(await sharePosterWall(blob, FILENAME, t(copyKeys.title)));
  }

  async function onSave() {
    if (!blob) return;
    setNote(null);
    finish(await savePosterWall(blob, FILENAME, t(copyKeys.title)));
  }

  async function onStories() {
    if (!blob) return;
    setNote(null);
    const outcome = await sharePosterWallToStories(blob, FILENAME);
    if (outcome === "shared") {
      finish(outcome);
      return;
    }
    // Instagram went missing or refused the hand-off: point at "Share…", which
    // still lists Instagram among its targets, and stop offering the direct route.
    setStories(false);
    setNote("storiesFailed");
  }

  const noteText =
    note === "unsupported"
      ? t("profile.wallShareUnsupported")
      : note === "failed"
        ? t("profile.wallShareFailed")
        : note === "storiesFailed"
          ? t("profile.wallStoriesFailed")
          : null;
  const ready = Boolean(blob);

  return (
    <>
      <button
        type="button"
        onClick={openSheet}
        disabled={count === 0}
        className="shrink-0 rounded-full bg-primary px-4 py-2 font-heading text-xs text-foreground transition-colors hover:bg-primary-dark disabled:opacity-60"
      >
        {t("profile.wallShare")}
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/60"
            onClick={() => setOpen(false)}
          >
            {/* Capped below the status bar, with the handle and the close
                button pinned above a scrolling body: uncapped, the third
                button pushed both up under the clock on a phone and left no
                way out (Vir, 15 Dec 2026). */}
            <div
              className="flex max-h-[calc(100dvh-env(safe-area-inset-top)-1.5rem)] w-full max-w-md flex-col rounded-t-3xl bg-surface pt-6"
              style={sheetStyle}
              onClick={(e) => e.stopPropagation()}
            >
              <div {...handleProps} className="mx-auto -mt-3 flex w-full shrink-0 justify-center pb-3 pt-3">
                <div className="h-1 w-10 rounded-full bg-muted/30" />
              </div>

              <div className="flex shrink-0 items-start justify-between gap-3 px-6">
                <div className="min-w-0">
                  <h2 className="font-display text-xl text-foreground">{t("profile.wallShare")}</h2>
                  <p className="mt-1 text-sm text-muted">{t("profile.wallSheetSub")}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={t("common.close")}
                  className="-mr-2 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:text-foreground"
                >
                  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                </button>
              </div>

              <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
                {/* Format picker - the three slide designs. */}
                <div className="mt-4 flex gap-1.5 rounded-full bg-background p-1">
                  {FORMATS.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => pickFormat(f.key)}
                      aria-pressed={format === f.key}
                      className={`flex-1 rounded-full px-3 py-2 text-xs font-heading transition-colors ${
                        format === f.key ? "bg-primary text-foreground" : "text-muted hover:text-foreground"
                      }`}
                    >
                      {t(f.labelKey)}
                    </button>
                  ))}
                </div>

                {/* The real exported image, so the preview can't drift from it. */}
                <div className="mt-4 flex justify-center">
                  <div className="relative aspect-[9/16] h-[min(38dvh,409px)] overflow-hidden rounded-2xl border border-muted/20 bg-background">
                    {previewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- a blob: object URL, not a remote asset for next/image
                      <img
                        src={previewUrl}
                        alt={t(copyKeys.title)}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-muted">
                        {note === "failed" ? t("profile.wallShareFailed") : t("profile.wallSharing")}
                      </div>
                    )}
                  </div>
                </div>

                {/* What the Wall is made of: posters, both, or just your photos.
                    Only when the fan actually has photos to choose. */}
                {format === "wall" && allPhotos.length > 0 && (
                  <div className="mt-4 flex gap-1.5 rounded-full bg-background p-1">
                    {WALL_CONTENTS.map((c) => (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() => pickWallContent(c.key)}
                        aria-pressed={wallContent === c.key}
                        className={`flex-1 rounded-full px-3 py-2 text-xs font-heading transition-colors ${
                          wallContent === c.key ? "bg-primary text-foreground" : "text-muted hover:text-foreground"
                        }`}
                      >
                        {t(c.labelKey)}
                      </button>
                    ))}
                  </div>
                )}

                <div className="mt-5 flex flex-col gap-2">
                  {stories && (
                    <button
                      type="button"
                      onClick={onStories}
                      disabled={!ready}
                      className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3.5 font-heading font-semibold text-foreground transition-colors hover:bg-primary-dark disabled:opacity-50"
                    >
                      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="3" width="18" height="18" rx="5" />
                        <circle cx="12" cy="12" r="4" />
                        <circle cx="17.5" cy="6.5" r="0.6" fill="currentColor" />
                      </svg>
                      {t("profile.wallShareStories")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onShare}
                    disabled={!ready}
                    className={
                      stories
                        ? "flex w-full items-center justify-center gap-2 rounded-full border border-muted/25 bg-background px-6 py-3.5 font-heading font-semibold text-foreground transition-colors hover:border-muted/40 disabled:opacity-50"
                        : "flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3.5 font-heading font-semibold text-foreground transition-colors hover:bg-primary-dark disabled:opacity-50"
                    }
                  >
                    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7" />
                      <path d="M12 15V4m0 0L8 8m4-4 4 4" />
                    </svg>
                    {stories ? t("profile.wallShareOther") : t("profile.wallShareStory")}
                  </button>
                  <button
                    type="button"
                    onClick={onSave}
                    disabled={!ready}
                    className="flex w-full items-center justify-center gap-2 rounded-full border border-muted/25 bg-background px-6 py-3.5 font-heading font-semibold text-foreground transition-colors hover:border-muted/40 disabled:opacity-50"
                  >
                    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14" />
                    </svg>
                    {t("profile.wallSaveImage")}
                  </button>
                </div>

                {noteText && <p className="mt-3 text-center text-xs leading-snug text-muted">{noteText}</p>}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
