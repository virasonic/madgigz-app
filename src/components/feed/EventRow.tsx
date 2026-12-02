"use client";

import Image from "next/image";
import { EventItem } from "@/lib/types";
import { useT } from "@/lib/i18n/LocaleProvider";
import { formatPrice } from "@/lib/event-seo";

// The list-shaped sibling of EventCard: thumbnail, title, venue · time, price.
// The feed's This Week pane and Explore's list view (#242 phase D) both render
// it, so the row can't drift between the two the way the grids once did.
export default function EventRow({ event, onOpen }: { event: EventItem; onOpen: () => void }) {
  const { t, locale } = useT();
  return (
    <button
      onClick={onOpen}
      className="flex w-full items-center gap-3 rounded-2xl bg-surface p-3 text-left transition-colors hover:bg-surface-raised"
    >
      <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl">
        {event.image ? (
          <Image src={event.image} alt={event.title} fill sizes="56px" className="object-cover" />
        ) : (
          <div aria-hidden="true" className="absolute inset-0" style={{ backgroundColor: event.accentColor }} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-heading text-sm text-foreground">{event.title}</p>
        <p className="truncate text-xs text-muted">
          {event.venue} · {event.time}
        </p>
      </div>
      <span className="shrink-0 text-xs text-muted">
        {event.price > 0 ? formatPrice(event.price, locale) : t("explore.free")}
      </span>
    </button>
  );
}
