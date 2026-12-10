"use client";

import Image from "next/image";
import { EventItem } from "@/lib/types";
import { useT } from "@/lib/i18n/LocaleProvider";
import { formatPrice } from "@/lib/event-seo";

// The list-shaped sibling of EventCard: thumbnail, title, venue · time, price.
// The feed's This Week pane and Explore's list view (#242 phase D) both render
// it, so the row can't drift between the two the way the grids once did.
//
// `columns` is Explore's full-width list: from md the same row lays out as
// Poster | Event | Venue | Time | Price, every row on one fixed grid template
// so the columns line up down the page. Below md it is the stacked row again -
// a phone column has no room for five columns. The feed's narrow This Week
// pane never passes it. A full-width row has room to spare, so in columns the
// poster is a larger 3:4 thumbnail (most posters are portrait) and the type
// steps up a size.
export default function EventRow({
  event,
  onOpen,
  columns = false,
}: {
  event: EventItem;
  onOpen: () => void;
  columns?: boolean;
}) {
  const { t, locale } = useT();
  return (
    <button
      onClick={onOpen}
      className={`flex w-full items-center gap-3 rounded-2xl bg-surface p-3 text-left transition-colors hover:bg-surface-raised ${
        columns ? "md:grid md:grid-cols-[4.5rem_minmax(0,5fr)_minmax(0,4fr)_5rem_6.5rem] md:gap-6" : ""
      }`}
    >
      <div
        className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-xl ${columns ? "md:h-24 md:w-[4.5rem]" : ""}`}
      >
        {event.image ? (
          <Image
            src={event.image}
            alt={event.title}
            fill
            sizes={columns ? "(min-width: 48rem) 72px, 56px" : "56px"}
            className="object-cover"
          />
        ) : (
          <div aria-hidden="true" className="absolute inset-0" style={{ backgroundColor: event.accentColor }} />
        )}
      </div>
      {/* md:contents dissolves this wrapper so its children become grid cells. */}
      <div className={`min-w-0 flex-1 ${columns ? "md:contents" : ""}`}>
        <p className={`truncate font-heading text-sm text-foreground ${columns ? "md:text-lg" : ""}`}>{event.title}</p>
        <p className={`truncate text-xs text-muted ${columns ? "md:hidden" : ""}`}>
          {event.venue} · {event.time}
        </p>
        {columns && (
          <>
            <span className="hidden truncate text-base text-muted md:block">{event.venue}</span>
            <span className="hidden text-base tabular-nums text-muted md:block">{event.time}</span>
          </>
        )}
      </div>
      <span className={`shrink-0 text-xs text-muted ${columns ? "md:text-right md:text-base md:tabular-nums md:text-foreground" : ""}`}>
        {event.price > 0 ? formatPrice(event.price, locale) : t("explore.free")}
      </span>
    </button>
  );
}
