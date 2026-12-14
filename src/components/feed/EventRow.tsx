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
// pane never passes it.
//
// How the wide row fills its space (#245, 10 Dec 2026). A row that spans the
// page with four short facts in it is mostly air. Enlarging the type to fill
// it was tried and read as a different site from the 12-14px chips and labels
// above it, so the row now fills with information instead: the poster is a 3:4
// thumbnail (most posters are portrait) that sets the row's height, and the two
// wide columns use that height with a second line - genres under the name, the
// address under the venue. Type stays on the page's own scale (18/16/14 before
// Explore's 90%). The name is DM Sans like the rest of the row (Vir's call),
// carried by weight rather than a second typeface.
export default function EventRow({
  event,
  onOpen,
  columns = false,
  roomy = false,
  genres,
}: {
  event: EventItem;
  onOpen: () => void;
  columns?: boolean;
  /** The feed's desktop This Week column: same stacked row, one step larger. */
  roomy?: boolean;
  /** Shown under the name in the columns layout only. */
  genres?: string[];
}) {
  const { t, locale } = useT();
  const price = event.price > 0 ? formatPrice(event.price, locale) : t("explore.free");
  const poster = (className: string, sizes: string) => (
    <div className={`relative shrink-0 overflow-hidden rounded-xl ${className}`}>
      {event.image ? (
        <Image src={event.image} alt={event.title} fill sizes={sizes} className="object-cover" />
      ) : (
        <div aria-hidden="true" className="absolute inset-0" style={{ backgroundColor: event.accentColor }} />
      )}
    </div>
  );

  if (!columns) {
    return (
      <button
        onClick={onOpen}
        className={`flex w-full items-center rounded-2xl bg-surface text-left transition-colors hover:bg-surface-raised ${
          roomy ? "gap-4 p-3.5" : "gap-3 p-3"
        }`}
      >
        {roomy ? poster("h-16 w-16", "64px") : poster("h-14 w-14", "56px")}
        <span className="block min-w-0 flex-1">
          <span className={`block truncate font-heading text-foreground ${roomy ? "text-base" : "text-sm"}`}>
            {event.title}
          </span>
          <span className={`block truncate text-muted ${roomy ? "mt-0.5 text-sm" : "text-xs"}`}>
            {event.venue} · {event.time}
          </span>
        </span>
        <span className={`shrink-0 text-muted ${roomy ? "text-sm" : "text-xs"}`}>{price}</span>
      </button>
    );
  }

  const genreLine = genres && genres.length > 0 ? genres.join(" · ") : null;
  const addressLine = event.venueAddress ?? event.city;
  return (
    <button
      onClick={onOpen}
      className="flex w-full items-center gap-3 rounded-2xl bg-surface p-3 text-left transition-colors hover:bg-surface-raised md:grid md:grid-cols-[3.75rem_minmax(0,5fr)_minmax(0,4fr)_4.5rem_6rem] md:gap-5"
    >
      {poster("h-14 w-14 md:h-20 md:w-[3.75rem]", "(min-width: 48rem) 60px, 56px")}
      {/* md:contents dissolves this wrapper so its children become grid cells. */}
      <span className="block min-w-0 flex-1 md:contents">
        <span className="block min-w-0">
          <span className="block truncate font-heading text-sm text-foreground md:font-sans md:text-base md:font-semibold lg:text-lg">
            {event.title}
          </span>
          <span className="block truncate text-xs text-muted md:hidden">
            {event.venue} · {event.time}
          </span>
          {genreLine && <span className="mt-0.5 hidden truncate text-sm text-muted md:block">{genreLine}</span>}
        </span>
        <span className="hidden min-w-0 md:block">
          <span className="block truncate text-base text-foreground">{event.venue}</span>
          {addressLine && <span className="mt-0.5 block truncate text-sm text-muted">{addressLine}</span>}
        </span>
        <span className="hidden text-base tabular-nums text-foreground md:block">{event.time}</span>
      </span>
      <span className="shrink-0 text-xs text-muted md:text-right md:text-base md:font-semibold md:tabular-nums md:text-foreground">
        {price}
      </span>
    </button>
  );
}
