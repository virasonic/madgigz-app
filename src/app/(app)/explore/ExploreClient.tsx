"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import EventCard from "@/components/feed/EventCard";
import EventRow from "@/components/feed/EventRow";
import DatePicker from "@/components/ui/DatePicker";
import TicketModal from "@/components/feed/TicketModal";
import Avatar from "@/components/ui/Avatar";
import { useGuestGate } from "@/components/auth/GuestGate";
import { createClient } from "@/lib/supabase/client";
import { toggleSavedEvent } from "@/lib/supabase/queries";
import { EventItem, PublicArtistProfile } from "@/lib/types";
import { scoreEvent, type FanPreferences } from "@/lib/fan-preferences";
import { useEventSheet } from "@/lib/useEventSheet";
import { useT } from "@/lib/i18n/LocaleProvider";
import CityBadge from "@/components/ui/CityBadge";
import { dateLocale, groupEventsByDay, shortEventDate, todayInMadrid, weekendRange } from "@/lib/dates";

interface ExploreClientProps {
  /** Null for a logged-out guest browsing Explore. */
  userId: string | null;
  initialEvents: EventItem[];
  initialSavedIds: string[];
  artists: PublicArtistProfile[];
  /** Promoters and venues (#88) - searchable alongside artists. */
  proAccounts: PublicArtistProfile[];
  genresByEvent: Record<string, string[]>;
  genreIdsByEvent: Record<string, string[]>;
  followedEventIds: string[];
  preferences: FanPreferences;
}

export default function ExploreClient({
  userId,
  initialEvents,
  initialSavedIds,
  artists,
  proAccounts,
  genresByEvent,
  genreIdsByEvent,
  followedEventIds,
  preferences,
}: ExploreClientProps) {
  const { t, locale } = useT();
  const router = useRouter();
  const { promptSignup, sheet: guestSheet } = useGuestGate();
  const [savedIds, setSavedIds] = useState<string[]>(initialSavedIds);
  // #102/#237: the open ticket sheet lives in the URL - the show's own
  // /event/... path - so back closes it and the bar shows the shareable link.
  // Resolved against the events on this page.
  const ticketModal = useEventSheet(initialEvents);
  const activeEvent = ticketModal.active;
  // The desktop SideNav search hands off here via ?q. Seed the box from it, and
  // re-sync when the param changes (searching again from the rail while already
  // on Explore doesn't remount this) using React's adjust-state-during-render
  // pattern rather than an effect - see the setState-in-effect note in CLAUDE.md.
  // Typing in the box only touches local state, so it's never clobbered.
  const qParam = useSearchParams().get("q") ?? "";
  const [query, setQuery] = useState(qParam);
  const [seenQ, setSeenQ] = useState(qParam);
  if (qParam !== seenQ) {
    setSeenQ(qParam);
    setQuery(qParam);
  }
  const [activeGenre, setActiveGenre] = useState<string | null>(null);

  // #242 phase D: date and price chips (RA leads with date; DICE with price),
  // a result count, and a grid/list toggle. "Today" is Madrid's calendar day,
  // read once per mount - it is only a filter bound, so a midnight rollover
  // mid-session costs nothing worse than a stale "Tonight" until reload.
  const [today] = useState(() => todayInMadrid());
  const [datePreset, setDatePreset] = useState<"tonight" | "weekend" | null>(null);
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [priceFilter, setPriceFilter] = useState<"free" | "under10" | null>(null);
  const [view, setView] = useState<"grid" | "list">("grid");
  const dateInputRef = useRef<HTMLInputElement>(null);

  // The genre and filter chips tuck away while the list is being scrolled down
  // and come back on the first scroll up (or at the top), so the pinned header
  // costs two rows less while someone is actually browsing posters. The page
  // scrolls inside the app shell, not the window, so listen on the nearest
  // scrolling ancestor.
  const headerRef = useRef<HTMLDivElement>(null);
  const [filtersHidden, setFiltersHidden] = useState(false);
  useEffect(() => {
    let scroller: HTMLElement | null = headerRef.current?.parentElement ?? null;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    if (!scroller) return;
    const el = scroller;
    let last = el.scrollTop;
    const onScroll = () => {
      const y = el.scrollTop;
      const delta = y - last;
      // Near the top the chips are always there; otherwise a few px of travel
      // is ignored so a resting finger or a trackpad's settle doesn't flicker
      // them.
      if (y < 48) setFiltersHidden(false);
      else if (delta > 6) setFiltersHidden(true);
      else if (delta < -6) setFiltersHidden(false);
      if (Math.abs(delta) > 6 || y < 48) last = y;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);
  // From md the chip opens our own calendar (DatePicker), anchored to the chip
  // it was clicked from; below md the platform's picker is the right one.
  const [calendarAnchor, setCalendarAnchor] = useState<DOMRect | null>(null);

  function openDatePicker(e: React.MouseEvent<HTMLButtonElement>) {
    if (window.matchMedia("(min-width: 768px)").matches) {
      setCalendarAnchor(e.currentTarget.getBoundingClientRect());
      return;
    }
    const el = dateInputRef.current;
    if (!el) return;
    // showPicker is the only way to pop the native calendar from a click on
    // something other than the input's own icon; older browsers fall back to
    // focusing the (invisible) input so the keyboard can still drive it.
    try {
      el.showPicker();
    } catch {
      el.focus();
    }
  }

  // Only genres actually on a live show - a filter chip that returns nothing is
  // worse than no chip.
  const availableGenres = useMemo(() => {
    const names = new Set<string>();
    initialEvents.forEach((e) => (genresByEvent[e.id] ?? []).forEach((g) => names.add(g)));
    return [...names].sort();
  }, [initialEvents, genresByEvent]);

  const trimmedQuery = query.trim().toLowerCase();

  const followed = useMemo(() => new Set(followedEventIds), [followedEventIds]);

  const filteredEvents = useMemo(() => {
    let list = initialEvents;
    if (activeGenre) {
      list = list.filter((event) => (genresByEvent[event.id] ?? []).includes(activeGenre));
    }
    if (trimmedQuery) {
      list = list.filter((event) =>
        [event.title, event.artist, event.venue, ...(genresByEvent[event.id] ?? [])]
          .join(" ")
          .toLowerCase()
          .includes(trimmedQuery)
      );
    }
    // A picked date wins over the presets; the chips clear each other.
    if (pickedDate) {
      list = list.filter((event) => event.date === pickedDate);
    } else if (datePreset === "tonight") {
      list = list.filter((event) => event.date === today);
    } else if (datePreset === "weekend") {
      const [from, to] = weekendRange(today);
      list = list.filter((event) => event.date >= from && event.date <= to);
    }
    if (priceFilter === "free") list = list.filter((event) => event.price === 0);
    else if (priceFilter === "under10") list = list.filter((event) => event.price < 10);
    // A featured show (#217) is pinned above everything, then artists you
    // follow float up, then shows matching your preferences (#170) within the
    // rest. Explore is discovery rather than a schedule, so unlike This Week it
    // can afford to break date order - and a stable sort keeps everything else
    // in the date order it arrived in. A fan with no preferences scores 0
    // everywhere, so this is a no-op for them.
    //
    // Featured sits ABOVE followed deliberately: it is an editorial pick for
    // everyone, and there is normally at most one, so it costs a follower one
    // row rather than burying their artists. It is filtered like any other show
    // - a genre chip that excludes it hides it, rather than pinning something
    // the fan just filtered out.
    return [...list].sort((a, b) => {
      const byFeatured = Number(b.featured) - Number(a.featured);
      if (byFeatured !== 0) return byFeatured;
      const byFollowed = Number(followed.has(b.id)) - Number(followed.has(a.id));
      if (byFollowed !== 0) return byFollowed;
      const scoreA = scoreEvent(preferences, {
        genreIds: genreIdsByEvent[a.id] ?? [],
        dateIso: a.date,
        timeStr: a.time,
        capacity: a.capacity,
      });
      const scoreB = scoreEvent(preferences, {
        genreIds: genreIdsByEvent[b.id] ?? [],
        dateIso: b.date,
        timeStr: b.time,
        capacity: b.capacity,
      });
      return scoreB - scoreA;
    });
  }, [initialEvents, trimmedQuery, activeGenre, genresByEvent, genreIdsByEvent, followed, preferences, pickedDate, datePreset, priceFilter, today]);

  // List view groups by day like the feed's This Week pane - a list that broke
  // date order for a preference score would read as random.
  const listGroups = useMemo(
    () => groupEventsByDay(filteredEvents, dateLocale(locale)),
    [filteredEvents, locale]
  );

  // Artists only appear once someone searches - listing every artist above the
  // grid by default would bury the shows Explore exists to surface.
  const filteredArtists = useMemo(() => {
    if (!trimmedQuery) return [];
    return artists.filter((artist) =>
      [artist.artistName, artist.username].join(" ").toLowerCase().includes(trimmedQuery)
    );
  }, [artists, trimmedQuery]);

  // Promoters and venues (#88), same match rule as artists. Shown in their own
  // section so a venue isn't filed under "Artists".
  const filteredPros = useMemo(() => {
    if (!trimmedQuery) return [];
    return proAccounts.filter((pro) =>
      [pro.artistName, pro.username].join(" ").toLowerCase().includes(trimmedQuery)
    );
  }, [proAccounts, trimmedQuery]);

  async function handleToggleSave(eventId: string) {
    // Guests can browse but not save - the tap becomes the sign-up prompt.
    if (!userId) {
      promptSignup();
      return;
    }
    const wasSaved = savedIds.includes(eventId);
    setSavedIds((ids) => (wasSaved ? ids.filter((id) => id !== eventId) : [...ids, eventId]));
    const supabase = createClient();
    const ok = await toggleSavedEvent(supabase, userId, eventId, wasSaved);
    if (!ok) {
      setSavedIds((ids) => (wasSaved ? [...ids, eventId] : ids.filter((id) => id !== eventId)));
      return;
    }
    // #185: the save is a client-only write, so the profile's Saved grid/count
    // (server-rendered) would show a stale value for up to 30s (staleTimes). A
    // refresh invalidates the client router cache so the next visit re-fetches.
    router.refresh();
  }

  return (
    <div>
      {/* #245: on the wide layout the page is drawn at 90%. Vir's call (10 Dec
          2026): Explore reads best with the browser zoomed out one step, so it
          now looks that way at 100%. `zoom` rather than smaller classes because
          it is exactly what the browser does - type, spacing and posters all
          shrink together. A browser at 90% also has a wider window in CSS
          pixels, which is what tips it into the five-column grid; hence the
          86.4rem (= 2xl x 0.9) breakpoints here instead of 2xl. The ticket
          sheet and the sign-up prompt sit outside this wrapper on purpose, so
          they keep their normal size. */}
      <div className="md:mx-auto md:max-w-5xl lg:[zoom:0.9] min-[86.4rem]:max-w-6xl">
      {/* #106: the title, search and genre chips are pinned so they stay
          reachable while the grid scrolls beneath. Each half paints its own
          opaque bg-background, so it covers the event cards passing under it;
          z-20 keeps it on top.

          Two halves because the chips hide on the way down (see filtersHidden).
          They slide up behind the title/search block with a transform, which
          leaves the header's layout height alone - collapsing the height
          instead would move the list under the reader's finger and fire a
          scroll event that brings the chips straight back. The gap they leave
          is see-through, and pointer-events-none on the wrapper lets clicks
          through it to the posters. Tabbing into a hidden chip brings them
          back. */}
      <div
        ref={headerRef}
        onFocusCapture={() => setFiltersHidden(false)}
        className="pointer-events-none sticky top-0 z-20"
      >
        <div className="pointer-events-auto relative z-10 bg-background px-4 pt-4">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 className="font-display text-2xl text-foreground">{t("explore.title")}</h1>
          <CityBadge />
        </div>

        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("explore.searchPlaceholder")}
          className="mb-4 w-full rounded-2xl border border-muted/20 bg-surface px-4 py-3 text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
        />
        </div>

        <div
          className={`bg-background px-4 pb-2 transition-[translate,opacity] duration-200 motion-reduce:transition-none ${
            filtersHidden ? "-translate-y-full opacity-0" : "pointer-events-auto"
          }`}
        >
        {availableGenres.length > 0 && (
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
            {availableGenres.map((genre) => (
              <button
                key={genre}
                onClick={() => setActiveGenre((current) => (current === genre ? null : genre))}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-heading transition-colors lg:px-[1.125rem] lg:py-2 lg:text-base ${
                  activeGenre === genre
                    ? "bg-primary text-foreground"
                    : "bg-surface text-foreground hover:bg-surface-raised"
                }`}
              >
                {genre}
              </button>
            ))}
          </div>
        )}

        <div className="-mx-4 mt-2 flex items-center gap-2 overflow-x-auto px-4 pb-1">
          <FilterChip
            active={!pickedDate && datePreset === "tonight"}
            onClick={() => {
              setPickedDate(null);
              setDatePreset((d) => (d === "tonight" ? null : "tonight"));
            }}
          >
            {t("explore.tonight")}
          </FilterChip>
          <FilterChip
            active={!pickedDate && datePreset === "weekend"}
            onClick={() => {
              setPickedDate(null);
              setDatePreset((d) => (d === "weekend" ? null : "weekend"));
            }}
          >
            {t("explore.thisWeekend")}
          </FilterChip>
          {/* The calendar chip wraps an invisible native date input so the
              platform's own picker does the work on a phone; from md the chip
              opens DatePicker instead. Either way the chip reads back the
              picked day and grows an × to clear it. */}
          <span className="relative shrink-0">
            <FilterChip active={Boolean(pickedDate)} onClick={openDatePicker}>
              <span className="flex items-center gap-1.5">
                <CalendarIcon />
                {pickedDate ? shortEventDate(pickedDate, locale) : t("explore.pickDate")}
              </span>
            </FilterChip>
            <input
              ref={dateInputRef}
              type="date"
              min={today}
              value={pickedDate ?? ""}
              onChange={(e) => {
                setPickedDate(e.target.value || null);
                setDatePreset(null);
              }}
              aria-label={t("explore.pickDate")}
              tabIndex={-1}
              className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
            />
          </span>
          {pickedDate && (
            <button
              type="button"
              onClick={() => setPickedDate(null)}
              aria-label={t("explore.clearDate")}
              className="shrink-0 rounded-full bg-surface px-2 py-1.5 text-xs text-foreground hover:bg-surface-raised lg:px-3 lg:py-2 lg:text-base"
            >
              ×
            </button>
          )}
          <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-muted/20" />
          <FilterChip
            active={priceFilter === "free"}
            onClick={() => setPriceFilter((p) => (p === "free" ? null : "free"))}
          >
            {t("explore.free")}
          </FilterChip>
          <FilterChip
            active={priceFilter === "under10"}
            onClick={() => setPriceFilter((p) => (p === "under10" ? null : "under10"))}
          >
            {t("explore.under10")}
          </FilterChip>
        </div>
        </div>
      </div>

      {calendarAnchor && (
        <DatePicker
          value={pickedDate}
          min={today}
          anchor={calendarAnchor}
          onChange={(date) => {
            setPickedDate(date);
            if (date) setDatePreset(null);
          }}
          onClose={() => setCalendarAnchor(null)}
        />
      )}

      <div className="px-4 pb-4">
      {filteredArtists.length > 0 && (
        <div className="mb-6">
          <h2 className="mb-3 font-heading text-sm uppercase tracking-wide text-muted">{t("explore.artistsHeading")}</h2>
          <div className="flex flex-col gap-2">
            {filteredArtists.map((artist) => (
              <Link
                key={artist.id}
                href={`/profile/${artist.username}`}
                className="flex items-center gap-3 rounded-2xl bg-surface p-3"
              >
                <Avatar photoUrl={artist.artistPhotoUrl} name={artist.artistName} size={44} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-heading text-sm text-foreground">
                    {artist.artistName}
                  </p>
                  {/* artistName falls back to username when an artist never set
                      one, so without this the same string renders twice. */}
                  {artist.artistName !== artist.username && (
                    <p className="truncate text-xs text-muted">@{artist.username}</p>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {filteredPros.length > 0 && (
        <div className="mb-6">
          <h2 className="mb-3 font-heading text-sm uppercase tracking-wide text-muted">
            {t("explore.organisersHeading")}
          </h2>
          <div className="flex flex-col gap-2">
            {filteredPros.map((pro) => (
              <Link
                key={pro.id}
                href={`/profile/${pro.username}`}
                className="flex items-center gap-3 rounded-2xl bg-surface p-3"
              >
                <Avatar photoUrl={pro.artistPhotoUrl} name={pro.artistName} size={44} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-heading text-sm text-foreground">{pro.artistName}</p>
                  {pro.artistName !== pro.username && (
                    <p className="truncate text-xs text-muted">@{pro.username}</p>
                  )}
                </div>
                {/* Which kind of organiser, so a venue reads as a venue and not
                    an act. proType is always set on a pro row. */}
                <span className="shrink-0 rounded-full bg-background px-2.5 py-1 text-[11px] font-heading text-muted">
                  {pro.proType === "venue"
                    ? t("profile.publicRoleVenue")
                    : t("profile.publicRolePromoter")}
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {filteredEvents.length > 0 && (
        <>
          {(filteredArtists.length > 0 || filteredPros.length > 0) && (
            <h2 className="mb-3 font-heading text-sm uppercase tracking-wide text-muted">{t("explore.eventsHeading")}</h2>
          )}
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-xs text-muted">
              {filteredEvents.length === 1
                ? t("explore.resultOne")
                : t("explore.resultMany", { count: filteredEvents.length })}
            </p>
            {/* Grid/list from md: the list is the feed's This Week rows, which
                phones already have one tab away. */}
            <div className="hidden items-center gap-1 md:flex">
              <ViewToggle active={view === "grid"} label={t("explore.viewGrid")} onClick={() => setView("grid")}>
                <GridIcon />
              </ViewToggle>
              <ViewToggle active={view === "list"} label={t("explore.viewList")} onClick={() => setView("list")}>
                <ListIcon />
              </ViewToggle>
            </div>
          </div>
          {view === "grid" ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 min-[86.4rem]:grid-cols-5">
              {filteredEvents.map((event) => (
                <EventCard
                  key={event.id}
                  event={event}
                  onOpen={() => ticketModal.open(event)}
                />
              ))}
            </div>
          ) : (
            <div>
              {/* Full width, one show per line: Poster | Event + genres |
                  Venue + address | Time | Price (EventRow's `columns`). */}
              {listGroups.map(([day, dayEvents]) => (
                <div key={day} className="mb-6">
                  <h3 className="mb-3 font-heading text-sm uppercase tracking-wide text-muted">{day}</h3>
                  <div className="flex flex-col gap-2">
                    {dayEvents.map((event) => (
                      <EventRow
                        key={event.id}
                        event={event}
                        columns
                        genres={genresByEvent[event.id]}
                        onOpen={() => ticketModal.open(event)}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {filteredEvents.length === 0 && filteredArtists.length === 0 && filteredPros.length === 0 && (
        <p className="text-sm text-muted">
          {trimmedQuery ? t("explore.noResults") : t("explore.noEvents")}
        </p>
      )}
      </div>
      </div>

      {activeEvent && (
        <TicketModal
          key={activeEvent.id}
          event={activeEvent}
          isGuest={!userId}
          liked={savedIds.includes(activeEvent.id)}
          onToggleLike={() => handleToggleSave(activeEvent.id)}
          onClose={ticketModal.close}
        />
      )}

      {guestSheet}
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-heading transition-colors lg:px-[1.125rem] lg:py-2 lg:text-base ${
        active ? "bg-primary text-foreground" : "bg-surface text-foreground hover:bg-surface-raised"
      }`}
    >
      {children}
    </button>
  );
}

function ViewToggle({
  active,
  label,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
        active ? "bg-surface text-foreground" : "text-muted hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

function CalendarIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="lg:size-[17px]">
      <rect x="3" y="5" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="2" />
      <path d="M3 10h18M8 3v4M16 3v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function GridIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="8" height="8" rx="2" stroke="currentColor" strokeWidth="2" />
      <rect x="13" y="3" width="8" height="8" rx="2" stroke="currentColor" strokeWidth="2" />
      <rect x="3" y="13" width="8" height="8" rx="2" stroke="currentColor" strokeWidth="2" />
      <rect x="13" y="13" width="8" height="8" rx="2" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
