import Image from "next/image";
import Link from "next/link";
import { eventPath } from "@/lib/event-url";
import { shortEventDate } from "@/lib/dates";
import { clockTime, formatPrice } from "@/lib/event-seo";
import type { Locale } from "@/lib/i18n/config";
import type { EventItem } from "@/lib/types";

// A show as a tile on the public pages (#242): the landing page's "tonight" row
// and the "more gigs" grid under an event. Unlike the in-app EventCard, which
// opens the ticket sheet and overlays the title on the poster, this is a plain
// link to the show's own page with the facts *below* the artwork, the way DICE
// lays its grid out - a poster already carries its own typography, and text
// drawn over it fights that on a wide screen where the tile is big enough to
// read. Server component: no state, no handlers, so it costs nothing on the
// pages that exist for crawlers.
export default function PublicEventTile({
  event,
  locale,
  freeLabel,
  priority = false,
  href,
}: {
  event: EventItem;
  locale: Locale;
  /** The word for a €0 show, already translated by the caller. */
  freeLabel: string;
  /** Above the fold on the landing page: let next/image preload it. */
  priority?: boolean;
  /** Where the tile goes, when not the show's plain path: inside the app the
   *  event page passes the ?layout=page marker so the intercepting route
   *  opens the next show as a page too (#242 round 2). */
  href?: string;
}) {
  return (
    <Link href={href ?? eventPath(event)} className="group flex min-w-0 flex-col gap-2">
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-2xl bg-surface">
        {event.image ? (
          <Image
            src={event.image}
            alt={event.title}
            fill
            sizes="(min-width: 1024px) 220px, (min-width: 640px) 30vw, 45vw"
            priority={priority}
            className="object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
        ) : (
          <div aria-hidden="true" className="absolute inset-0" style={{ backgroundColor: event.accentColor }} />
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="font-heading text-sm leading-snug text-foreground line-clamp-2">{event.title}</p>
        <p className="text-xs text-accent">
          {shortEventDate(event.date, locale)} · {clockTime(event.time)}
        </p>
        <p className="text-xs text-muted line-clamp-1">{event.venue}</p>
        <p className="text-xs text-foreground/80">
          {event.price > 0 ? formatPrice(event.price, locale) : freeLabel}
        </p>
      </div>
    </Link>
  );
}
