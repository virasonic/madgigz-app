"use client";

import Image from "next/image";
import { EventItem } from "@/lib/types";
import { useT } from "@/lib/i18n/LocaleProvider";
import { shortEventDate } from "@/lib/dates";
import { formatPrice } from "@/lib/event-seo";

// The tile behind Explore and an artist's show grid. Deliberately just a tile:
// liking and sharing live in the ticket sheet this opens, next to the show they
// act on, so every route into an event - Explore, This Week, For You - gets the
// same controls in the same place instead of each grid growing its own.
//
// Phones keep the title over the poster's foot. From lg (#242 phase D) the
// text moves under the poster, DICE-style, so the artwork is never dimmed and
// the venue and price fit without crowding the art.
export default function EventCard({
  event,
  onOpen,
}: {
  event: EventItem;
  onOpen: () => void;
}) {
  const { t, locale } = useT();
  const date = shortEventDate(event.date, locale);
  const price = event.price > 0 ? formatPrice(event.price, locale) : t("explore.free");
  return (
    <button
      onClick={onOpen}
      className="w-full text-left transition-transform duration-150 hover:scale-[1.02]"
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-2xl">
        {/* A show with no poster yet (seeded or admin-created without an image)
            gets its accent colour as the tile rather than the browser's broken-
            image glyph over a black square. */}
        {event.image ? (
          <Image
            src={event.image}
            alt={event.title}
            fill
            sizes="(min-width: 1024px) 240px, 50vw"
            className="object-cover"
          />
        ) : (
          <div aria-hidden="true" className="absolute inset-0" style={{ backgroundColor: event.accentColor }} />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent lg:hidden" />
        {/* #217: an editorially featured show. Sits top-left, above the gradient
            but clear of the title block, and reads on a poster of any colour
            because it carries its own solid background. */}
        {event.featured && (
          <span className="absolute left-2 top-2 rounded-full bg-primary px-2 py-0.5 text-[10px] font-heading uppercase tracking-wide text-foreground">
            {t("explore.featuredBadge")}
          </span>
        )}
        <div className="absolute bottom-0 left-0 right-0 p-3 lg:hidden">
          <p className="font-display text-sm text-foreground line-clamp-1">{event.title}</p>
          <p className="text-xs text-muted">
            {date} · {price}
          </p>
        </div>
      </div>
      <div className="hidden pt-2 lg:block">
        <p className="font-display text-sm text-foreground line-clamp-1">{event.title}</p>
        <p className="truncate text-xs text-muted">
          {date} · {event.venue}
        </p>
        <p className="mt-0.5 text-xs text-foreground">{price}</p>
      </div>
    </button>
  );
}
