"use client";

import Image from "next/image";
import Link from "next/link";
import { Wordmark } from "@/components/ui/Wordmark";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { ArtistStatus, Role } from "@/lib/types";
import { canActAsArtist, isArtistRole } from "@/lib/roles";
import { useT } from "@/lib/i18n/LocaleProvider";
import { useLiveUnreadCount } from "@/lib/realtime";
import { BellIcon, ExploreIcon, FeedIcon, FriendsIcon, GearIcon, MegaphoneIcon, NoteIcon, PersonIcon, PlusIcon, RecuerdosIcon, ShieldIcon, TicketIcon } from "@/components/ui/nav-icons";
import SignInModal from "@/components/auth/SignInModal";

interface NavItem {
  href: string;
  label: string;
  icon: (active: boolean) => React.ReactNode;
  /** Unread count, shown as a pill. Only the Notifications row uses it. */
  badge?: number;
}

// The desktop counterpart to BottomNav (#105): a persistent left rail, TikTok-web
// style. Hidden below lg, where the bottom nav takes over. Shares its icons and
// active-state logic with BottomNav so the two can't drift.
// Personal rows a guest can't use - routed to sign-in (with next) instead of
// opening a page that would just bounce them.
const GUEST_GATED = new Set(["/saved", "/recuerdos", "/friends", "/notifications", "/profile", "/profile?settings=1"]);

export default function SideNav({
  role,
  artistStatus,
  userId,
  unreadCount = 0,
  isGuest = false,
  isPro = false,
}: {
  role: Role;
  artistStatus: ArtistStatus | null;
  userId: string;
  unreadCount?: number;
  isGuest?: boolean;
  /** Active promoter/venue account (#88) - gets a rail row into /pro. */
  isPro?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useT();
  const liveUnread = useLiveUnreadCount(userId, unreadCount);

  // The rail search drives Explore's results live: as you type it updates the
  // Explore query, and Explore re-syncs its filter from ?q (adjust-state-during-
  // render, see ExploreClient) so results appear as you type — reusing Explore's
  // search, not a second implementation. While already on Explore we update ?q
  // *shallowly* via the History API (the #102 trick useUrlModal uses) so the
  // server component doesn't re-run and scroll doesn't jump; from any other page
  // we navigate to Explore once, then subsequent keystrokes go shallow.
  const [search, setSearch] = useState("");

  // #211a: a guest clicking a gated tab opens the sign-in modal in place (set to
  // the tab they wanted) instead of being thrown to the full /signin screen.
  const [signInNext, setSignInNext] = useState<string | null>(null);

  function runSearch(value: string) {
    setSearch(value);
    const q = value.trim();
    const url = q ? `/explore?q=${encodeURIComponent(q)}` : "/explore";
    if (pathname === "/explore") {
      window.history.replaceState(null, "", url);
    } else {
      router.push(url);
    }
  }
  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = search.trim();
    router.push(q ? `/explore?q=${encodeURIComponent(q)}` : "/explore");
  }

  const items: NavItem[] = [
    { href: "/feed", label: t("nav.feed"), icon: FeedIcon },
    // "From MadGigz" announcements. Desktop gives them a first-class rail row
    // that opens the panel beside the feed (via the ?panel= param FeedClient
    // reads) rather than the awkward bottom sheet the mobile header still uses.
    // Never pathname-active (its href carries a query the pathname never has),
    // which is right — it's an action, not a destination.
    { href: "/feed?panel=announcements", label: t("feed.announcements"), icon: MegaphoneIcon },
    { href: "/explore", label: t("nav.explore"), icon: ExploreIcon },
    { href: "/saved", label: t("nav.tickets"), icon: TicketIcon },
    // #230 is a fan-account reformat only: fans get the Recuerdos row; artists
    // and everyone else keep the rail exactly as it was (Friends only).
    ...(role === "fan" ? [{ href: "/recuerdos", label: t("nav.recuerdos"), icon: RecuerdosIcon }] : []),
    { href: "/friends", label: t("nav.friends"), icon: FriendsIcon },
    { href: "/notifications", label: t("notifications.title"), icon: BellIcon, badge: liveUnread },
    { href: "/profile", label: t("nav.profile"), icon: isArtistRole(role) ? NoteIcon : PersonIcon },
  ];

  // Approved artists get a direct "Add Show" row — the create-a-gig action they
  // otherwise reach only from the profile screen. Same full gate the feed "+"
  // uses (artist-capable AND approved); the add-show page still guards the
  // payout requirement (#85) on top. Desktop only, like the whole rail.
  if (canActAsArtist({ role, artistStatus })) {
    items.push({ href: "/profile/add-show", label: t("profile.addShow"), icon: PlusIcon });
  }

  // Admins get a link straight to the web admin panel, under Profile. Desktop
  // only (this whole rail is), and the /admin routes are gated server-side by
  // requireAdmin regardless, so this is a convenience shortcut, not the control.
  // Label stays English on purpose — the admin panel is English-only by design.
  if (role === "admin") {
    items.push({ href: "/admin", label: "Admin panel", icon: ShieldIcon });
  }

  // The analyst (#228) gets only the exports page - /exports is the one staff
  // surface that accepts the role, and it is gated server-side regardless.
  if (role === "analyst") {
    items.push({ href: "/exports", label: "Exports", icon: ShieldIcon });
  }

  // Promoters and venues get the same shortcut into their own panel. Gated
  // server-side by requirePro regardless, so this is convenience, not control.
  // English on purpose, like the admin row - /pro is English-only by design.
  if (isPro) {
    items.push({ href: "/pro", label: "Pro panel", icon: ShieldIcon });
  }

  // Settings sits last, mirroring the profile gear. It opens the same ?settings=1
  // sheet (useUrlModal) that ProfileClient renders, so navigating here from any
  // page lands on the profile with Settings open. Never pathname-active (its href
  // carries a query the pathname never has) — it's an action, like Announcements.
  items.push({ href: "/profile?settings=1", label: t("settings.title"), icon: GearIcon });

  return (
    <>
    {/* From md (768px) the rail is icon-only, 4rem wide, so a half-screen
        window or an 11" iPad gets the desktop shell instead of a phone column
        floating in the dark (#154, #242 phase B). From lg it widens to the
        labelled rail with the search box. */}
    <nav className="hidden md:flex md:w-16 md:shrink-0 md:flex-col md:gap-1 md:border-r md:border-muted/15 md:px-2 md:py-5 lg:w-60 lg:px-3">
      <Link href="/feed" className="mb-4 flex justify-center lg:block lg:px-3" aria-label="MadGigz">
        <Image src="/icons/icon-192.png" alt="" width={36} height={36} className="h-9 w-9 rounded-xl lg:hidden" />
        <Wordmark width={148} className="hidden lg:block" />
      </Link>

      <form onSubmit={submitSearch} className="mb-3 hidden lg:block">
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">
            <SearchIcon />
          </span>
          <input
            type="search"
            value={search}
            onChange={(e) => runSearch(e.target.value)}
            placeholder={t("explore.searchPlaceholder")}
            aria-label={t("explore.searchPlaceholder")}
            className="w-full rounded-xl border border-muted/20 bg-surface py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>
      </form>

      {items.map((item) => {
        const active = pathname === item.href;
        const gated = isGuest && GUEST_GATED.has(item.href);
        const className = `flex items-center justify-center gap-3 rounded-2xl px-0 py-2.5 text-sm font-heading transition-colors lg:justify-start lg:px-3 ${
          active
            ? "bg-surface text-primary"
            : "text-muted hover:bg-surface/60 hover:text-foreground"
        }`;
        const inner = (
          <>
            <span className="relative">
              {item.icon(active)}
              {/* Icon-only rail: the unread count collapses to a dot. */}
              {item.badge ? (
                <span aria-hidden="true" className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-primary lg:hidden" />
              ) : null}
            </span>
            <span className="hidden lg:inline">{item.label}</span>
            {item.badge ? (
              <span className="ml-auto hidden rounded-full bg-primary px-2 py-0.5 text-xs text-foreground lg:inline">
                {item.badge}
              </span>
            ) : null}
          </>
        );
        // Gated tab + guest: open the sign-in modal in place (#211a) rather than
        // navigate to /signin. Otherwise a normal rail link.
        return gated ? (
          <button
            key={item.href}
            type="button"
            onClick={() => setSignInNext(item.href)}
            className={`${className} w-full text-left`}
            title={item.label}
            aria-label={item.label}
          >
            {inner}
          </button>
        ) : (
          <Link key={item.href} href={item.href} className={className} title={item.label} aria-label={item.label}>
            {inner}
          </Link>
        );
      })}
    </nav>
    {signInNext !== null && (
      <SignInModal next={signInNext} onClose={() => setSignInNext(null)} />
    )}
    </>
  );
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="m16 16 4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
