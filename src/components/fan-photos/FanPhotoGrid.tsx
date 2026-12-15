"use client";

import { useMemo, useState } from "react";
import { useT } from "@/lib/i18n/LocaleProvider";
import { inAppEventPath } from "@/lib/event-url";
import type { FanPhoto } from "@/lib/fan-photos";
import type { EventItem } from "@/lib/types";
import PhotoViewer from "./PhotoViewer";

// The Fan photos tab on an organiser's page (#195): every approved photo as a
// grid, each captioned with its show and opening full screen with a way through
// to that night. The organiser's own profile reuses it and passes canHide /
// onHide for the photos that are theirs to take down.
export default function FanPhotoGrid({
  photos,
  events,
  canHide,
  onHide,
  className = "",
}: {
  photos: FanPhoto[];
  /** The shows the photos come from, for the link to the night. */
  events: EventItem[];
  canHide?: (photo: FanPhoto) => boolean;
  onHide?: (photo: FanPhoto) => void;
  className?: string;
}) {
  const { t } = useT();
  const [open, setOpen] = useState<FanPhoto | null>(null);
  const eventById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);

  return (
    <div className={className}>
      <div className="grid grid-cols-3 gap-2 lg:grid-cols-5 lg:gap-3">
        {photos.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setOpen(p)}
            className="relative aspect-[3/4] overflow-hidden rounded-xl bg-surface"
            aria-label={p.eventTitle ?? t("fanPhotos.title")}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- Supabase Storage URL */}
            <img src={p.mediaUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
            {p.eventTitle && (
              <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-4 text-left font-heading text-[10px] text-foreground">
                {p.eventTitle}
              </span>
            )}
          </button>
        ))}
      </div>
      {open && (
        <PhotoViewer
          photo={open}
          onClose={() => setOpen(null)}
          eventHref={inAppEventPath(eventById.get(open.eventId) ?? open.eventId)}
          onHide={
            onHide && canHide?.(open)
              ? () => {
                  setOpen(null);
                  onHide(open);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
