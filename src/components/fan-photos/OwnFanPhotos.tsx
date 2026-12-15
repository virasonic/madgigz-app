"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { reviewAllPending, reviewFanPhoto } from "@/app/(app)/profile/fan-photo-actions";
import { useT } from "@/lib/i18n/LocaleProvider";
import { dateLocale } from "@/lib/dates";
import type { FanPhoto, FanPhotoStatus } from "@/lib/fan-photos";
import type { EventItem } from "@/lib/types";
import FanPhotoGrid from "./FanPhotoGrid";
import FanPhotoReviewCard from "./FanPhotoReviewCard";
import PhotoViewer from "./PhotoViewer";

type Reviewed = Exclude<FanPhotoStatus, "pending">;

// The Fan photos tab on an organiser's OWN profile (#195): what is waiting for
// them, grouped by night, then what their public page shows, then what they hid.
// Photos from a show they were only tagged on arrive already approved - whoever
// runs that show reviews it - so they appear in the grid with no controls.
export default function OwnFanPhotos({
  photos,
  shows,
  taggedShows,
}: {
  photos: FanPhoto[];
  /** Shows this account runs: theirs to review. */
  shows: EventItem[];
  /** Shows they are only tagged on. */
  taggedShows: EventItem[];
}) {
  const { t, locale } = useT();
  const router = useRouter();
  // What was just tapped, laid over the server's rows until the refresh brings
  // them back with the same status. Dropped for a photo whose save failed.
  const [decided, setDecided] = useState<Record<string, Reviewed>>({});
  const [open, setOpen] = useState<FanPhoto | null>(null);
  const [error, setError] = useState(false);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  const managed = useMemo(() => new Map(shows.map((s) => [s.id, s])), [shows]);
  const allShows = useMemo(() => [...taggedShows, ...shows], [taggedShows, shows]);
  // The public page leaves out a hidden or cancelled show, photos included.
  const billed = useMemo(
    () => new Set(allShows.filter((s) => s.active && !s.cancelled).map((s) => s.id)),
    [allShows]
  );

  const current = photos.map((p) => (decided[p.id] ? { ...p, status: decided[p.id] } : p));
  const waiting = current.filter((p) => p.status === "pending");
  const onPage = current.filter((p) => p.status === "approved" && billed.has(p.eventId));
  const hidden = current.filter((p) => p.status === "hidden");

  const nights = new Map<string, FanPhoto[]>();
  for (const p of waiting) nights.set(p.eventId, [...(nights.get(p.eventId) ?? []), p]);

  function decide(targets: FanPhoto[], status: Reviewed, save: () => Promise<{ ok: boolean }>) {
    setError(false);
    setDecided((d) => ({ ...d, ...Object.fromEntries(targets.map((p) => [p.id, status])) }));
    startTransition(async () => {
      // A request that never reaches the server rejects instead of returning
      // { ok: false }; nothing was saved either way.
      let ok = false;
      try {
        ok = (await save()).ok;
      } catch {
        ok = false;
      }
      if (!ok) {
        const failed = new Set(targets.map((p) => p.id));
        setDecided((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !failed.has(id))));
        setError(true);
        return;
      }
      router.refresh();
    });
  }

  const review = (photo: FanPhoto, status: Reviewed) =>
    decide([photo], status, () => reviewFanPhoto(photo.id, photo.eventId, status));

  if (current.length === 0) {
    return <p className="text-sm leading-relaxed text-muted">{t("fanPhotos.ownEmpty")}</p>;
  }

  const heading = "font-heading text-sm uppercase tracking-wide text-muted";

  return (
    <div className="flex flex-col gap-8">
      {error && (
        <p className="text-sm text-danger" role="alert">
          {t("fanPhotos.reviewFailed")}
        </p>
      )}

      {waiting.length > 0 && (
        <section>
          <h2 className={heading}>
            {t("fanPhotos.ownWaiting")} · {waiting.length}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">{t("fanPhotos.reviewIntro")}</p>
          {[...nights].map(([eventId, nightPhotos]) => {
            const show = managed.get(eventId);
            return (
              <div key={eventId} className="mt-4">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <p className="min-w-0 truncate font-heading text-sm text-foreground">
                    {show?.title ?? nightPhotos[0].eventTitle}
                    {show && (
                      <span className="text-muted">
                        {" · "}
                        {new Date(show.date).toLocaleDateString(dateLocale(locale), {
                          day: "numeric",
                          month: "short",
                          timeZone: "UTC",
                        })}
                      </span>
                    )}
                  </p>
                  {nightPhotos.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        decide(nightPhotos, "approved", () =>
                          reviewAllPending(eventId, "approved", nightPhotos.map((p) => p.id))
                        )
                      }
                      disabled={isPending}
                      className="shrink-0 rounded-full border border-muted/40 px-3 py-1.5 font-heading text-xs text-foreground disabled:opacity-60"
                    >
                      {t("fanPhotos.approveAllShow")}
                    </button>
                  )}
                </div>
                <div className="flex flex-col gap-3">
                  {nightPhotos.map((p) => (
                    <FanPhotoReviewCard
                      key={p.id}
                      photo={p}
                      disabled={isPending}
                      onOpen={() => setOpen(p)}
                      onReview={(status) => review(p, status)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </section>
      )}

      <section>
        <h2 className={heading}>
          {t("fanPhotos.ownOnPage")}
          {onPage.length > 0 ? ` · ${onPage.length}` : ""}
        </h2>
        {onPage.length === 0 ? (
          <p className="mt-2 text-sm text-muted">{t("fanPhotos.ownOnPageEmpty")}</p>
        ) : (
          <FanPhotoGrid
            photos={onPage}
            events={allShows}
            canHide={(p) => managed.has(p.eventId)}
            onHide={(p) => review(p, "hidden")}
            className="mt-3"
          />
        )}
      </section>

      {/* Folded away like hidden shows, but one tap from being undone. */}
      {hidden.length > 0 && (
        <section>
          <button
            type="button"
            onClick={() => setHiddenOpen((v) => !v)}
            aria-expanded={hiddenOpen}
            className="flex items-center gap-2 py-1 font-heading text-sm text-muted"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className={`transition-transform duration-150 ${hiddenOpen ? "rotate-90" : ""}`}
            >
              <path
                d="M9 6l6 6-6 6"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {t("fanPhotos.ownHidden")} ({hidden.length})
          </button>
          {hiddenOpen && (
            <div className="mt-2 flex flex-col gap-3">
              {hidden.map((p) => (
                <FanPhotoReviewCard
                  key={p.id}
                  photo={p}
                  disabled={isPending}
                  onOpen={() => setOpen(p)}
                  onReview={(status) => review(p, status)}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {open && <PhotoViewer photo={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
