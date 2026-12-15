"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import TicketModal from "@/components/feed/TicketModal";
import EventRow from "@/components/feed/EventRow";
import LikeButton from "@/components/feed/LikeButton";
import ShareEventButton from "@/components/feed/ShareEventButton";
import ReportButton from "@/components/feed/ReportButton";
import ContentReelCard from "@/components/feed/ContentReelCard";
import AnnouncementCard from "@/components/feed/AnnouncementCard";
import FeedIntroCard from "@/components/feed/FeedIntroCard";
import AddContentModal from "@/components/artist/AddContentModal";
import { useGuestGate } from "@/components/auth/GuestGate";
import { createClient } from "@/lib/supabase/client";
import { fetchContentPosts, toggleSavedEvent } from "@/lib/supabase/queries";
import { AppUser, ContentPost, EventItem } from "@/lib/types";
import { canActAsOrganiser } from "@/lib/roles";
import { audienceAllows } from "@/lib/announcement-audience";
import { getSeenAnnouncements, markAnnouncementSeen } from "@/lib/seen-announcements";
import { useUrlModal } from "@/lib/useUrlModal";
import { useEventSheet } from "@/lib/useEventSheet";
import { FEED_TO_TOP_EVENT } from "@/lib/ui-events";
import { useT } from "@/lib/i18n/LocaleProvider";
import { useDragToDismiss } from "@/components/ui/useDragToDismiss";
import { dateLocale, groupEventsByDay } from "@/lib/dates";
import CityBadge from "@/components/ui/CityBadge";
import PreferencesDropdown from "@/components/preferences/PreferencesDropdown";
import { announcementAccent } from "@/lib/accent";

type Pane = "forYou" | "thisWeek";

// Remember which reel the fan is on so returning from an artist profile (or any
// sub-page) lands back on it rather than the top (#143 feedback). Keyed by the
// reel's post id, not a raw scroll offset, so it survives the feed re-ordering
// that the seen-announcements pass applies — and falls back to the top when the
// saved reel is gone. sessionStorage: per-tab, cleared when the tab closes.
const FEED_POS_KEY = "mg.feed.forYouPostId";
function saveFeedPos(postId: string) {
  try {
    sessionStorage.setItem(FEED_POS_KEY, postId);
  } catch {
    // best-effort; a feed that can't remember its spot still works
  }
}
function loadFeedPos(): string | null {
  try {
    return sessionStorage.getItem(FEED_POS_KEY);
  } catch {
    return null;
  }
}

// ...and which pane they were on, for the same reason (#202). Remembering the
// reel but not the tab it lives in only half-worked: a round trip to an artist
// profile re-mounted this component at the #174 default, This Week, and the
// restore below is guarded on For You being open - so the saved reel sat there
// unreached until the fan tapped "For You" themselves, at which point it
// suddenly appeared. Two mechanisms, and only one of them was persisted.
const FEED_PANE_KEY = "mg.feed.pane";
function saveFeedPane(pane: Pane) {
  try {
    sessionStorage.setItem(FEED_PANE_KEY, pane);
  } catch {
    // best-effort, same as the position above
  }
}
function loadFeedPane(): Pane | null {
  try {
    const v = sessionStorage.getItem(FEED_PANE_KEY);
    return v === "forYou" || v === "thisWeek" ? v : null;
  } catch {
    return null;
  }
}

interface FeedEntry {
  post: ContentPost;
  /** Null for a MadGigz announcement - see addendum_028. */
  event: EventItem | null;
}

// How many unseen announcements sit above the gigs. A few, so a new signup
// meets "what this is" straight away, but not so many that they scroll past a
// wall of the app before reaching any actual music. The rest are NOT hidden -
// they follow the reels, so the whole set is always reachable.
const TOP_UNSEEN = 3;

// For You is content-only (no bare event posters) - each entry is a content
// post paired with the show it's actually about. A post whose event isn't in
// allEvents (hidden or deleted) is dropped rather than shown with no event.
function buildForYouFeed(
  allEvents: EventItem[],
  allPosts: ContentPost[],
  followed: Set<string>,
  seenAnnouncements: Set<string>,
  intros: ContentPost[]
): FeedEntry[] {
  // Reversed: the query hands everything back newest-first, which is right for
  // artist reels and exactly wrong for a numbered explainer set - it met people
  // with "3 of 3" and finished on "Welcome to MadGigz".
  const announcements = allPosts.filter((post) => !post.eventId).reverse();

  // Date-only compare in UTC, the same "today" fetchEvents' upcomingOnly uses.
  const today = new Date().toISOString().slice(0, 10);
  const entries = allPosts.flatMap((post) => {
    if (!post.eventId) return [];
    const event = allEvents.find((e) => e.id === post.eventId);
    // Drop reels for gigs that have already happened — a past show has nothing
    // left to sell, so it shouldn't ride the For You feed (Vir, 6 Sep 2026).
    return event && event.date >= today ? [{ post, event }] : [];
  });

  // Followed artists first, newest-first within each half. A stable sort keeps
  // the created_at order the query already applied, so this only lifts the
  // followed ones rather than reshuffling everything.
  const sorted = entries.sort(
    (a, b) => Number(followed.has(b.event.id)) - Number(followed.has(a.event.id))
  );

  const asEntry = (post: ContentPost): FeedEntry => ({ post, event: null });
  // Artist intro reels (#143 → discovery): "meet a new artist" cards. They have
  // no event, so they render via FeedIntroCard.
  const introEntries = intros.map(asEntry);

  // Content order For You surfaces (Vir, 22 Oct 2026): gig-linked REELS (video)
  // first, then the artist intro videos, then gig-linked PHOTOS last. Anything
  // that isn't a video (an image, or a rare text-only post) rides with the
  // photos at the end so nothing is dropped; each half keeps its followed-first
  // order.
  const concertReels = sorted.filter((e) => e.post.mediaType === "video");
  const concertPhotos = sorted.filter((e) => e.post.mediaType !== "video");

  if (announcements.length === 0) {
    return [...concertReels, ...introEntries, ...concertPhotos];
  }

  const unseen = announcements.filter((post) => !seenAnnouncements.has(post.id));
  const seen = announcements.filter((post) => seenAnnouncements.has(post.id));

  // Nothing is dropped: a few unseen announcement cards lead, then the gig reels,
  // the artist intros and the gig photos, then any remaining unseen cards and the
  // already-read ones.
  return [
    ...unseen.slice(0, TOP_UNSEEN).map(asEntry),
    ...concertReels,
    ...introEntries,
    ...concertPhotos,
    ...unseen.slice(TOP_UNSEEN).map(asEntry),
    ...seen.map(asEntry),
  ];
}


// Computed once at module load rather than during render, per React's purity rules.
const NOW = Date.now();
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function withinNextWeek(items: EventItem[]) {
  return items.filter((event) => {
    const eventTime = new Date(event.date).getTime();
    return eventTime >= NOW && eventTime <= NOW + WEEK_MS;
  });
}

interface FeedClientProps {
  /** Null for a logged-out guest browsing the feed (they can look, not act). */
  user: AppUser | null;
  initialEvents: EventItem[];
  initialPosts: ContentPost[];
  /** Recent artist intro reels injected into For You for discovery (#143). */
  initialIntros: ContentPost[];
  shows: EventItem[];
  initialSavedIds: string[];
  followedEventIds: string[];
}

export default function FeedClient({
  user,
  initialEvents,
  initialPosts,
  initialIntros,
  shows,
  initialSavedIds,
  followedEventIds,
}: FeedClientProps) {
  const { t, locale } = useT();
  const router = useRouter();
  const { promptSignup, sheet: guestSheet } = useGuestGate();
  // Open on For You: now that there's enough content it's the right landing pane
  // (it was temporarily switched to This Week under #174 while For You was thin).
  // A within-session choice still wins via loadFeedPane below.
  const [pane, setPane] = useState<Pane>("forYou");
  // Desktop preferences dropdown (lg pill, top left).
  const [prefsOpen, setPrefsOpen] = useState(false);
  // Restored after mount, not in a lazy initialiser: the server has no window,
  // so reading sessionStorage during render would hydrate a different pane than
  // it rendered. Same shape (and the same disable) as the seen-announcements
  // read further down. Costs one paint of For You on the way back, which is the
  // price of the pane being server-rendered at all - the alternative, a URL
  // param, puts a history entry behind every tab tap.
  useEffect(() => {
    const saved = loadFeedPane();
    if (!saved) return;
    // From lg (#242 round 2) For You and This Week sit side by side, so a
    // pane saved on a phone must not land a desktop on the list alone.
    if (saved === "thisWeek" && window.matchMedia("(min-width: 1024px)").matches) return;
    /* eslint-disable-next-line react-hooks/set-state-in-effect -- see above */
    setPane(saved);
  }, []);
  const [allPosts, setAllPosts] = useState<ContentPost[]>(initialPosts);
  // Announcements (posts with no event) can be aimed at fans or at organisers
  // (addendum_055); hide the ones not meant for this viewer. Reel posts (with an
  // event) always pass through — the audience filter is announcement-only. A
  // guest is treated as a fan. NOT a security control, just noise removal.
  const isOrganiserViewer = user ? canActAsOrganiser(user) : false;
  const visiblePosts = useMemo(
    () => allPosts.filter((post) => post.eventId || audienceAllows(post.audience, isOrganiserViewer)),
    [allPosts, isOrganiserViewer]
  );
  // #102: the open ticket and the announcements sheet live in the URL now, so
  // the back button closes them, they survive a refresh, and a ticket link is
  // shareable. The ticket sheet's URL is the show's own /event/... path (#237).
  const ticketModal = useEventSheet(initialEvents);
  const announcementsModal = useUrlModal("panel");
  const announcementsOpen = announcementsModal.value === "announcements";
  const [addContentOpen, setAddContentOpen] = useState(false);
  const [savedIds, setSavedIds] = useState<string[]>(initialSavedIds);
  // Browsers block autoplay-with-sound, so reels start muted like TikTok/Reels;
  // shared (not per-card) so unmuting once stays unmuted as you scroll.
  const [reelsMuted, setReelsMuted] = useState(true);

  const followed = useMemo(() => new Set(followedEventIds), [followedEventIds]);

  // Desktop-only prev/next arrows scroll the snap feed by exactly one card
  // (each slide is the container's own height), so a click lands on the next
  // reel and snap-mandatory keeps it aligned. Trackpad scrolling is unaffected.
  const forYouScrollRef = useRef<HTMLDivElement>(null);
  const thisWeekScrollRef = useRef<HTMLDivElement>(null);
  const scrollFeed = useCallback((dir: 1 | -1) => {
    const el = forYouScrollRef.current;
    if (!el) return;
    el.scrollBy({ top: dir * el.clientHeight, behavior: "smooth" });
  }, []);

  // Tapping the Feed tab while already on the feed scrolls the active pane back
  // to the top (BottomNav dispatches FEED_TO_TOP_EVENT). Re-subscribes on pane
  // change so it targets whichever list is showing.
  useEffect(() => {
    const onToTop = () => {
      const el = pane === "forYou" ? forYouScrollRef.current : thisWeekScrollRef.current;
      el?.scrollTo({ top: 0, behavior: "smooth" });
    };
    window.addEventListener(FEED_TO_TOP_EVENT, onToTop);
    return () => window.removeEventListener(FEED_TO_TOP_EVENT, onToTop);
  }, [pane]);

  // Which reel is in view, so we can eagerly preload it and its neighbours (#135)
  // — the first video was slow to start because nothing was fetched until it
  // scrolled into view AND play() fired. Each slide is exactly the container's
  // height, so the index is scrollTop / clientHeight. rAF-throttled; only the
  // active reel ±1 get preload="auto", the rest stay "none" to spare egress.
  const [activeIndex, setActiveIndex] = useState(0);
  // Latest built feed, read (not subscribed) inside the scroll handler so it can
  // map the active index → post id without re-creating the handler every render.
  const forYouFeedRef = useRef<FeedEntry[]>([]);
  const scrollTickRef = useRef(false);
  const handleFeedScroll = useCallback(() => {
    if (scrollTickRef.current) return;
    scrollTickRef.current = true;
    requestAnimationFrame(() => {
      scrollTickRef.current = false;
      const el = forYouScrollRef.current;
      if (!el || el.clientHeight === 0) return;
      const idx = Math.round(el.scrollTop / el.clientHeight);
      setActiveIndex((prev) => (prev === idx ? prev : idx));
      // Remember the reel in view so a round-trip to an artist profile returns here.
      const entry = forYouFeedRef.current[idx];
      if (entry) saveFeedPos(entry.post.id);
    });
  }, []);

  // Pull-to-refresh (#136): pulling down while already at the top of the reel
  // feed re-fetches the posts. The threshold to fire and the live pull distance
  // (for the spinner) live in refs so the touch handlers stay stable; only the
  // render mirror goes through state.
  const REFRESH_AT = 72;
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const pullRef = useRef({ startY: 0, active: false, dist: 0 });

  const doRefresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      const supabase = createClient();
      setAllPosts(await fetchContentPosts(supabase));
    } catch {
      // A failed refresh just keeps the current feed - nothing to surface.
    } finally {
      refreshingRef.current = false;
      pullRef.current.dist = 0;
      setRefreshing(false);
      setPullDistance(0);
    }
  }, []);

  // Native, non-passive touch listeners: React attaches touchmove as passive, so
  // preventDefault (needed to suppress iOS rubber-band / Android's own PTR while
  // we drive our own) wouldn't take. Re-attached when the feed pane mounts.
  useEffect(() => {
    const el = forYouScrollRef.current;
    if (!el) return;
    const st = pullRef.current;

    function onStart(e: TouchEvent) {
      if (!el || el.scrollTop > 0 || refreshingRef.current) {
        st.active = false;
        return;
      }
      st.startY = e.touches[0].clientY;
      st.active = true;
    }
    function onMove(e: TouchEvent) {
      if (!st.active || !el) return;
      if (el.scrollTop > 0) {
        st.active = false;
        st.dist = 0;
        setPullDistance(0);
        return;
      }
      const dy = e.touches[0].clientY - st.startY;
      if (dy <= 0) {
        st.dist = 0;
        setPullDistance(0);
        return;
      }
      // Drive our own pull and hold back the browser's overscroll bounce.
      e.preventDefault();
      st.dist = Math.min(dy * 0.5, 120); // resistance + cap
      setPullDistance(st.dist);
    }
    function onEnd() {
      if (!st.active) return;
      st.active = false;
      if (st.dist >= REFRESH_AT) void doRefresh();
      else {
        st.dist = 0;
        setPullDistance(0);
      }
    }

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
    // Re-attach when the reel pane mounts/unmounts (the scroll node changes).
  }, [doRefresh, pane]);

  // Read once, on mount, and never updated while the pane is open. That is
  // deliberate: marking a card seen must not re-order the list under the
  // finger of the person currently reading it. The new order applies next time
  // they open the feed.
  const [seenAnnouncements, setSeenAnnouncements] = useState<Set<string>>(new Set());
  const [seenLoaded, setSeenLoaded] = useState(false);
  useEffect(() => {
    // localStorage cannot be read during render: the server has no window, so
    // a lazy useState initialiser would return an empty set on the server and a
    // populated one on the client, and the feed would hydrate in a different
    // order than it rendered. Reading after mount is the correct shape here.
    /* eslint-disable react-hooks/set-state-in-effect -- see above */
    setSeenAnnouncements(new Set(getSeenAnnouncements()));
    setSeenLoaded(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  const handleAnnouncementSeen = useCallback((id: string) => {
    markAnnouncementSeen(id);
  }, []);

  // The show behind ?ticket=<id>. Null when the param is absent or points at an
  // event this feed doesn't hold (e.g. a stale link) - the sheet just stays shut.
  const activeEvent = ticketModal.active;

  // Don't show an artist their own intro reel as a discovery card. A guest has
  // no id, so nothing is excluded - they see the full set.
  const discoveryIntros = useMemo(
    () => initialIntros.filter((p) => p.artistId !== user?.id),
    [initialIntros, user?.id]
  );
  const forYouFeed = useMemo(
    () => buildForYouFeed(initialEvents, visiblePosts, followed, seenAnnouncements, discoveryIntros),
    [initialEvents, visiblePosts, followed, seenAnnouncements, discoveryIntros]
  );

  // Mirror the built feed into a ref after each commit (never during render) so
  // the scroll handler can map index → post id without being recreated.
  useEffect(() => {
    forYouFeedRef.current = forYouFeed;
  });

  // Once the seen-order is applied, position the feed explicitly (overriding the
  // browser's own restore of the inner snap container). Land on the reel the fan
  // last had in view — so a round-trip to an artist profile returns to their reel
  // (#143 feedback) — or the TOP when there's no saved spot or it's since gone.
  // Restoring by post id (not a raw scroll offset) keeps the old guard against
  // landing mid-feed on a seen announcement that dropped to the bottom. A ref
  // guard makes it run once (the feed is in deps only so the lookup sees the
  // seen-ordered list, not to re-fire on every feed change). rAF so it runs
  // after the browser's own scroll restoration.
  const restoredRef = useRef(false);
  useEffect(() => {
    // Only when For You is actually showing (#174 defaults to This Week, so the
    // For You pane - and its scroll node - isn't mounted at first). Guarding on
    // pane means the restore runs the first time For You is opened, not on mount,
    // and the restoredRef keeps it a one-shot so it never yanks the list while
    // someone is browsing.
    if (!seenLoaded || restoredRef.current || pane !== "forYou") return;
    const el = forYouScrollRef.current;
    if (!el) return;
    restoredRef.current = true;
    const savedId = loadFeedPos();
    const idx = savedId ? forYouFeed.findIndex((e) => e.post.id === savedId) : -1;
    const target = idx > 0 ? idx : 0;
    const raf = requestAnimationFrame(() => {
      el.scrollTo({ top: target * el.clientHeight });
      if (target > 0) setActiveIndex(target);
    });
    return () => cancelAnimationFrame(raf);
  }, [seenLoaded, forYouFeed, pane]);
  // groupEventsByDay re-sorts by date, and Array.sort is stable, so pre-sorting
  // followed-first keeps the days in order while lifting followed artists
  // within each one. This Week is a schedule; it can't stop being chronological.
  // The day headers ("viernes 15 agosto") follow the app's language.
  const dl = dateLocale(locale);
  const weeklyGroups = useMemo(
    () =>
      groupEventsByDay(
        [...withinNextWeek(initialEvents)].sort(
          (a, b) => Number(followed.has(b.id)) - Number(followed.has(a.id))
        ),
        dl
      ),
    [initialEvents, followed, dl]
  );

  async function refreshContent() {
    const supabase = createClient();
    setAllPosts(await fetchContentPosts(supabase));
  }

  // Liking in the feed and saving from Explore/an artist's page are the same
  // underlying action (saved_events) - a heart tapped here shows up as a
  // liked event on the Tickets page, and vice versa, rather than being two
  // disconnected concepts.
  async function handleToggleLike(eventId: string) {
    // A guest has nowhere to store a like - turn the tap into the sign-up prompt
    // rather than a silent no-op or a server error.
    if (!user) {
      promptSignup();
      return;
    }
    const wasLiked = savedIds.includes(eventId);
    setSavedIds((ids) => (wasLiked ? ids.filter((id) => id !== eventId) : [...ids, eventId]));
    const supabase = createClient();
    const ok = await toggleSavedEvent(supabase, user.id, eventId, wasLiked);
    // Put the heart back if the write was refused, rather than leaving it
    // showing a like that doesn't exist.
    if (!ok) {
      setSavedIds((ids) => (wasLiked ? [...ids, eventId] : ids.filter((id) => id !== eventId)));
      return;
    }
    // #185: refresh so the profile's Saved grid/count (server-rendered) don't
    // serve a stale cached payload for up to 30s after this client-only save.
    router.refresh();
  }

  // Only ever read inside the organiser-only "post an update" flow, which a
  // guest can't open (the "+" button is gated on canActAsOrganiser below). A
  // promoter posts as their business, not under a personal handle.
  const artistName = user ? user.proName ?? user.artistName ?? user.username : "";

  // Newest-first for the panel: a fresh announcement belongs at the TOP of the
  // catch-up list, not buried under the whole intro set (allPosts arrives
  // newest-first, so no reverse). The feed *reel* keeps its own oldest-first
  // ordering in buildForYouFeed, so the numbered intro cards still read as a
  // sequence when scrolled - only this list flips. Empty means the button hides
  // rather than opening to nothing.
  const announcements = useMemo(
    () => visiblePosts.filter((post) => !post.eventId),
    [visiblePosts]
  );

  const isFan = Boolean(user && !canActAsOrganiser(user));
  const sidePill = (open: boolean) =>
    `flex items-center gap-2 rounded-full px-4 py-2 font-heading text-sm transition-colors ${
      open ? "bg-primary text-foreground" : "bg-surface text-muted hover:bg-surface-raised hover:text-foreground"
    }`;

  return (
    <div className="relative flex h-full flex-col">
      <div className="flex justify-center pt-3">
        <CityBadge />
      </div>
      {/* lg: the feed's two side actions as labelled pills stacked at the
          screen's left edge, level with the city badge and clear of both
          columns - Preferences (fans) and Announcements under it. Each drops
          its panel down beneath itself rather than leaving the feed or
          opening from the top bar. Opening one closes the other. */}
      {(isFan || announcements.length > 0) && (
        <div className="absolute left-6 top-3 z-30 hidden flex-col items-start gap-2 lg:flex">
          {isFan && (
            <button
              type="button"
              onClick={() => {
                if (announcementsOpen) announcementsModal.close();
                setPrefsOpen((v) => !v);
              }}
              aria-expanded={prefsOpen}
              className={sidePill(prefsOpen)}
            >
              <TuneIcon />
              {t("preferences.title")}
            </button>
          )}
          {announcements.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setPrefsOpen(false);
                if (announcementsOpen) announcementsModal.close();
                else announcementsModal.open("announcements");
              }}
              aria-expanded={announcementsOpen}
              className={sidePill(announcementsOpen)}
            >
              <MegaphoneIcon />
              {t("feed.announcements")}
            </button>
          )}
        </div>
      )}
      {prefsOpen && user && (
        <div className="hidden lg:contents">
          <PreferencesDropdown userId={user.id} onClose={() => setPrefsOpen(false)} />
        </div>
      )}
      <div className="relative mx-auto flex w-full justify-center gap-2 px-4 pb-4 pt-2 md:max-w-[26rem]">
        {/* Mobile only: md opens announcements from the top bar's megaphone
            and lg from the pill under Preferences, each dropping a panel,
            not this header + sheet. */}
        {announcements.length > 0 && (
          <button
            type="button"
            onClick={() => announcementsModal.open("announcements")}
            aria-label={t("feed.fromMadgigz")}
            className="absolute left-4 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-surface text-muted md:hidden"
          >
            <MegaphoneIcon />
          </button>
        )}
        {user && canActAsOrganiser(user) && (
          <button
            type="button"
            onClick={() => setAddContentOpen(true)}
            aria-label={t("feed.postUpdate")}
            className="absolute right-4 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-lg text-foreground lg:hidden"
          >
            +
          </button>
        )}
        {/* Compose (#121): rendered inside this relative header so its desktop
            popover anchors under the "+" above (right-4 / top-full); on mobile
            it's a bottom sheet. */}
        {addContentOpen && user && (
          <AddContentModal
            shows={shows}
            artistName={artistName}
            onClose={() => setAddContentOpen(false)}
            onPosted={refreshContent}
          />
        )}
        {/* #170: fans get a quick way into their discovery preferences from the
            feed. Organisers use this spot for the post "+", so fans only.
            From lg this header row has no tabs and the button floated over
            the This Week column, so it moves to the left edge (below). */}
        {user && !canActAsOrganiser(user) && (
          <Link
            href="/preferences"
            aria-label={t("preferences.title")}
            className="absolute right-4 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-surface text-muted lg:hidden"
          >
            <TuneIcon />
          </Link>
        )}
        {(
          [
            ["forYou", t("feed.forYou")],
            ["thisWeek", t("feed.thisWeek")],
          ] as [Pane, string][]
        ).map(([value, label]) => (
          // The two tabs, up to md. From lg (#242 round 2) both panes are on
          // screen at once, each under its own heading, so no toggle.
          <button
            key={value}
            onClick={() => {
              setPane(value);
              saveFeedPane(value);
            }}
            className={`rounded-full px-5 py-2 text-sm font-heading transition-colors lg:hidden ${
              pane === value
                ? "bg-primary text-foreground"
                : "bg-surface text-muted hover:bg-surface-raised hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* From lg (#242 round 2): For You and This Week side by side in the
          middle of the screen - the reel column at a fixed width, the week's
          list beside it - instead of a reel alone with the list at the edge. */}
      <div className="min-h-0 flex-1 md:flex md:flex-row lg:justify-center lg:gap-8 lg:px-6">
        {/* Desktop: announcements drop down as a panel under the bar's
            megaphone, top right (#211c); the reel stays put. Hidden on
            mobile, where the bottom sheet below handles it instead. */}
        {announcementsOpen && (
          <DesktopAnnouncements
            announcements={announcements}
            belowPreferences={isFan}
            onClose={announcementsModal.close}
          />
        )}
        <div className="relative h-full min-h-0 min-w-0 md:flex-1 lg:flex lg:w-[32rem] lg:flex-none lg:flex-col">
        {/* Centred, because the card beneath is centred in the column (its
            width follows the pane height) and a heading hugging the column's
            left edge sat a hand's width away from it. */}
        <h2 className="hidden shrink-0 pb-3 text-center font-display text-xl text-foreground lg:block">{t("feed.forYou")}</h2>
        <div className="relative h-full min-h-0 lg:h-auto lg:flex-1">
        {pane === "forYou" ? (
          forYouFeed.length === 0 ? (
            <p className="mt-6 px-4 text-center text-sm text-muted">{t("feed.emptyForYou")}</p>
          ) : (
            <div className="relative h-full">
            {/* Pull-to-refresh spinner (#136). Floats at the top and follows the
                pull; a floating badge rather than transforming the snap track,
                which would fight scroll-snap. */}
            {(pullDistance > 0 || refreshing) && (
              <div
                className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center pt-3"
                style={{
                  // Cap the travel so the badge stays in the empty top-centre band
                  // (avatar sits left, mute right) instead of sliding down over the
                  // reel — a full-screen video has no list to pull open.
                  transform: `translateY(${Math.min(refreshing ? 28 : pullDistance * 0.45, 28)}px)`,
                  opacity: refreshing ? 1 : Math.min(pullDistance / REFRESH_AT, 1),
                  transition: pullDistance === 0 && !refreshing ? "transform .2s, opacity .2s" : "none",
                }}
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-black/50 text-foreground backdrop-blur-md">
                  <RefreshIcon spinning={refreshing} angle={pullDistance * 2.4} />
                </div>
              </div>
            )}
            <div
              ref={forYouScrollRef}
              onScroll={handleFeedScroll}
              className="no-scrollbar h-full w-full snap-y snap-mandatory overflow-y-scroll overscroll-y-contain"
            >
              {forYouFeed.map((entry, index) => (
                // Mobile: the card fills the viewport (unchanged). Desktop: centre
                // a fixed 9:16 card that fits *inside* the window — height clamped
                // to the smaller of the viewport or a 26rem-wide card's height, so
                // the video never re-crops as the window gets taller or shorter.
                <div
                  key={entry.post.id}
                  // snap-always (scroll-snap-stop: always) makes each swipe stop on
                  // the very next reel instead of coasting past several - Android
                  // Chrome otherwise honours snap-mandatory only loosely on a fast
                  // flick, where iOS Safari is naturally stickier.
                  // From xl (#242 phase E) the snap item is a 1fr/auto/1fr grid:
                  // the card stays centred and the like/share column sits in
                  // the right-hand track, outside the video, TikTok-web style.
                  // The card also grows to the pane height there instead of
                  // the 26rem cap, with a little air top and bottom - but no
                  // wider than the column leaves room for: on a tall window a
                  // height-led 9:16 card outgrew the fixed column and the This
                  // Week list painted over its right side. The snap item is a
                  // size container so the card can take the smaller of the
                  // two (100cqh, or the width minus both side tracks as 16:9).
                  className="h-full w-full snap-start snap-always md:flex md:items-center md:justify-center xl:grid xl:grid-cols-[1fr_auto_1fr] xl:[container-type:size]"
                >
                  <div className="h-full w-full overflow-hidden md:aspect-[9/16] md:h-[min(100%,calc(26rem*16/9))] md:w-auto md:rounded-2xl xl:col-start-2 xl:h-[min(calc(100cqh-2rem),calc((100cqw-9rem)*16/9))]">
                  {entry.event ? (
                    <ContentReelCard
                      post={entry.post}
                      event={entry.event}
                      muted={reelsMuted}
                      onToggleMute={() => setReelsMuted((v) => !v)}
                      onOpen={() => ticketModal.open(entry.event!)}
                      liked={savedIds.includes(entry.event.id)}
                      onToggleLike={() => handleToggleLike(entry.event!.id)}
                      preload={Math.abs(index - activeIndex) <= 1 ? "auto" : "none"}
                    />
                  ) : entry.post.isIntro ? (
                    <FeedIntroCard
                      post={entry.post}
                      muted={reelsMuted}
                      onToggleMute={() => setReelsMuted((v) => !v)}
                      preload={Math.abs(index - activeIndex) <= 1 ? "auto" : "none"}
                    />
                  ) : (
                    <AnnouncementCard
                      post={entry.post}
                      muted={reelsMuted}
                      onToggleMute={() => setReelsMuted((v) => !v)}
                      onSeen={handleAnnouncementSeen}
                    />
                  )}
                  </div>
                  {entry.event && (
                    <div className="hidden xl:col-start-3 xl:flex xl:flex-col xl:items-center xl:gap-6 xl:self-end xl:justify-self-start xl:pb-12 xl:pl-5">
                      <LikeButton
                        event={entry.event}
                        liked={savedIds.includes(entry.event.id)}
                        onToggle={() => handleToggleLike(entry.event!.id)}
                      />
                      <ShareEventButton event={entry.event} />
                      <ReportButton contentPostId={entry.post.id} />
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Desktop-only prev/next, TikTok-web style. Anchored just past the
                right edge of the centred 26rem card; snaps one reel per click.
                pointer-events-none on the column so its empty space never
                blocks a tap or scroll on the card behind it. Trackpad scroll
                is unaffected. From xl the card's width follows the pane height,
                so the fixed offset no longer lands beside it: the arrows dock
                to the pane's right edge instead, where TikTok keeps them. */}
            <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 ml-[13.5rem] hidden -translate-y-1/2 flex-col gap-3 md:flex lg:left-auto lg:right-0 lg:ml-0">
              <button
                type="button"
                onClick={() => scrollFeed(-1)}
                aria-label={t("feed.previousReel")}
                className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full bg-surface text-muted backdrop-blur transition-colors hover:bg-primary hover:text-foreground"
              >
                <ChevronIcon dir="up" />
              </button>
              <button
                type="button"
                onClick={() => scrollFeed(1)}
                aria-label={t("feed.nextReel")}
                className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full bg-surface text-muted backdrop-blur transition-colors hover:bg-primary hover:text-foreground"
              >
                <ChevronIcon dir="down" />
              </button>
            </div>
            </div>
          )
        ) : (
          <div ref={thisWeekScrollRef} className="mx-auto h-full w-full overflow-y-auto px-4 pb-6 md:max-w-xl">
            {weeklyGroups.length === 0 ? (
              <p className="mt-6 text-center text-sm text-muted">{t("feed.emptyThisWeek")}</p>
            ) : (
              weeklyGroups.map(([day, dayEvents]) => (
                <div key={day} className="mb-6">
                  <h3 className="mb-3 font-heading text-sm uppercase tracking-wide text-muted">
                    {day}
                  </h3>
                  <div className="flex flex-col gap-3">
                    {dayEvents.map((event) => (
                      <EventRow key={event.id} event={event} onOpen={() => ticketModal.open(event)} />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
        </div>
        </div>

        {/* lg (#242): the This Week list beside For You, under its own
            heading - the same groups the tab renders for phones and md. */}
        {pane === "forYou" && (
          // Sized so lg (1024px) still fits reel 32rem + gap + list; wider
          // screens give the list room to breathe instead of leaving air.
          <aside className="hidden w-[26rem] shrink-0 flex-col lg:flex xl:w-[32rem] 2xl:w-[36rem]">
            <h2 className="shrink-0 px-2 pb-3 font-display text-xl text-foreground">{t("feed.thisWeek")}</h2>
            <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto pb-6">
              {weeklyGroups.length === 0 ? (
                <p className="text-sm text-muted">{t("feed.emptyThisWeek")}</p>
              ) : (
                weeklyGroups.map(([day, dayEvents]) => (
                  <div key={day} className="mb-5">
                    <h3 className="mb-2 font-heading text-xs uppercase tracking-wide text-muted">{day}</h3>
                    <div className="flex flex-col gap-2">
                      {dayEvents.map((event) => (
                        <EventRow key={event.id} event={event} roomy onOpen={() => ticketModal.open(event)} />
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      {/* lg (#242 round 2): the organiser's compose action as a floating pill
          at the bottom of the screen, labelled, instead of the small "+" in
          the header row - the one thing an artist comes to the feed to do. */}
      {user && canActAsOrganiser(user) && (
        <button
          type="button"
          onClick={() => setAddContentOpen(true)}
          className="fixed bottom-8 left-1/2 z-10 hidden -translate-x-1/2 items-center gap-2 rounded-full bg-primary px-7 py-4 font-heading font-semibold text-base text-foreground shadow-2xl shadow-black/50 transition-colors hover:bg-primary-dark lg:flex"
        >
          <span aria-hidden="true" className="text-xl leading-none">+</span>
          {t("feed.addContent")}
        </button>
      )}

      {activeEvent && (
        <TicketModal
          key={activeEvent.id}
          event={activeEvent}
          isGuest={!user}
          liked={savedIds.includes(activeEvent.id)}
          onToggleLike={() => handleToggleLike(activeEvent.id)}
          onClose={ticketModal.close}
        />
      )}

      {guestSheet}

      {announcementsOpen && (
        <AnnouncementsSheet
          announcements={announcements}
          onClose={announcementsModal.close}
        />
      )}
    </div>
  );
}

function ChevronIcon({ dir }: { dir: "up" | "down" }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={dir === "down" ? "rotate-180" : undefined}
    >
      <path d="M6 15l6-6 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function RefreshIcon({ spinning, angle }: { spinning: boolean; angle: number }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={spinning ? "animate-spin" : undefined}
      style={spinning ? undefined : { transform: `rotate(${angle}deg)` }}
    >
      <path
        d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MegaphoneIcon() {
  // A real bullhorn (Lucide "megaphone"): a horn opening to the right with a
  // small handle - the old icon was a speaker cone + sound waves, which read as
  // a volume control.
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m3 11 18-5v12L3 14v-3z" />
      <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
    </svg>
  );
}

// Sliders / tune icon for the fan preferences shortcut (#170).
function TuneIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="15" cy="6" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="7" cy="12" r="2.2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="13" cy="18" r="2.2" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

// The list of MadGigz's own posts - a catch-up list, not the full-screen swipe
// cards. Shared by the mobile bottom sheet and the desktop side column so the
// two renderings can't drift.
function AnnouncementsList({ announcements }: { announcements: ContentPost[] }) {
  return (
    <div className="flex flex-col gap-3">
      {announcements.map((post) => {
        const accent = announcementAccent(post.accentColor).glow;
        const hasMedia = Boolean(post.image) || post.mediaType === "video";
        return (
          <div key={post.id} className="flex items-start gap-3 rounded-2xl bg-background p-3">
            <div
              className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl"
              style={
                hasMedia
                  ? undefined
                  : {
                      backgroundImage: `radial-gradient(120% 100% at 20% 15%, ${accent}66, transparent 60%)`,
                      backgroundColor: "#0a0807",
                    }
              }
            >
              {post.mediaType === "image" && post.image ? (
                // eslint-disable-next-line @next/next/no-img-element -- Storage URL, small thumb
                <img src={post.image} alt="" className="h-full w-full object-cover" />
              ) : post.mediaType === "video" && post.videoUrl ? (
                <video src={post.videoUrl} className="h-full w-full object-cover" muted />
              ) : (
                <span className="font-display text-base" style={{ color: accent }}>
                  MGz
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              {post.headline && (
                <p className="font-heading text-sm text-foreground">{post.headline}</p>
              )}
              {post.caption && <p className="text-sm text-muted">{post.caption}</p>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Mobile: the bottom sheet, unchanged - the right affordance on a phone. Hidden
// on desktop, which shows DesktopAnnouncements beside the feed instead.
function AnnouncementsSheet({
  announcements,
  onClose,
}: {
  announcements: ContentPost[];
  onClose: () => void;
}) {
  const { t } = useT();
  const { handleProps, sheetStyle } = useDragToDismiss(onClose);
  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 md:hidden"
      onClick={onClose}
    >
      <div
        className="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-surface p-6 pb-10"
        style={sheetStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div {...handleProps} className="mx-auto -mt-3 mb-2 flex w-full justify-center pb-3 pt-3">
          <div className="h-1 w-10 rounded-full bg-muted/30" />
        </div>
        <h2 className="font-display text-xl text-foreground">{t("feed.fromMadgigz")}</h2>
        <p className="mt-1 text-sm text-muted">{t("feed.announcementsSubtitle")}</p>
        <div className="mt-5">
          <AnnouncementsList announcements={announcements} />
        </div>
      </div>
    </div>
  );
}

// Desktop (#211c): announcements as a dropdown panel floated over the top-left
// of the feed, anchored under the header strip. It used to be an in-flow
// column (#120) that pushed the reel sideways and read as a third pane; a
// popover leaves the reel where it is and closes on a click outside or Esc,
// like a notifications tray. Its own scroll, capped at most of the viewport.
function DesktopAnnouncements({
  announcements,
  belowPreferences,
  onClose,
}: {
  announcements: ContentPost[];
  /** lg: whether the Announcements pill sits under the Preferences one,
   *  which decides how far down its panel starts. */
  belowPreferences: boolean;
  onClose: () => void;
}) {
  const { t } = useT();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      {/* Click-outside catcher. Transparent: the reel stays visible and the
          panel reads as a tray, not a modal. */}
      <div className="fixed inset-0 z-20 hidden md:block" onClick={onClose} aria-hidden="true" />
      {/* md: under the top bar's megaphone, top right. lg: under the
          Announcements pill at the left edge, the same box and place as the
          Preferences dropdown. */}
      <aside
        className={`absolute right-4 top-2 z-30 hidden max-h-[75vh] w-[22rem] flex-col rounded-2xl border border-muted/15 bg-surface shadow-2xl md:flex lg:left-6 lg:right-auto lg:w-[24rem] ${
          belowPreferences
            ? "lg:top-[6.25rem] lg:max-h-[calc(100%-7.5rem)]"
            : "lg:top-14 lg:max-h-[calc(100%-4.5rem)]"
        }`}
      >
      <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
        <div className="min-w-0">
          <h2 className="font-display text-xl text-foreground">{t("feed.fromMadgigz")}</h2>
          <p className="mt-1 text-sm text-muted">{t("feed.announcementsSubtitle")}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("feed.closeAnnouncements")}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface text-muted transition-colors hover:bg-primary hover:text-foreground"
        >
          <CloseIcon />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
        <AnnouncementsList announcements={announcements} />
      </div>
      </aside>
    </>
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
