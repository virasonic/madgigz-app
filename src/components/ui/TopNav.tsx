"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { Wordmark } from "@/components/ui/Wordmark";
import BackButton from "@/components/ui/BackButton";
import LanguageToggle from "@/components/ui/LanguageToggle";
import SignInModal from "@/components/auth/SignInModal";
import { ArtistStatus, Role } from "@/lib/types";
import { canActAsArtist, isArtistRole } from "@/lib/roles";
import { useT } from "@/lib/i18n/LocaleProvider";
import { useLiveUnreadCount } from "@/lib/realtime";
import {
  BellIcon,
  ExploreIcon,
  FeedIcon,
  FriendsIcon,
  GearIcon,
  MegaphoneIcon,
  NoteIcon,
  PersonIcon,
  PlusIcon,
  RecuerdosIcon,
  ShieldIcon,
  TicketIcon,
  TonightIcon,
} from "@/components/ui/nav-icons";

interface NavItem {
  href: string;
  label: string;
  icon: (active: boolean) => React.ReactNode;
}

// The one desktop chrome (#242, round 2): a top bar from md, on every page a
// signed-in person or a stranger can see - the (app) shell and PublicShell both
// draw it, so Explore, the feed, a profile and the public event page share a
// header instead of the app having a left rail and the public pages a bar.
// Phones never see it: the (app) shell keeps BottomNav and PublicShell keeps
// its compact header below md.
//
// From md the primary rows are icons (a half-screen window, an 11" iPad); from
// lg they are text links, public-shell style, and the search box appears.
//
// Personal rows a guest can't use route to the sign-in modal (with next) in
// place, rather than to a page that would just bounce them (#211a).
const GUEST_GATED = new Set(["/saved", "/recuerdos", "/friends", "/notifications", "/profile", "/profile?settings=1"]);

export interface TopNavProps {
  role: Role;
  artistStatus: ArtistStatus | null;
  userId: string;
  unreadCount?: number;
  isGuest?: boolean;
  /** Active promoter/venue account (#88) - gets a row into /pro. */
  isPro?: boolean;
  /** Show the back chip before the wordmark (a public page a signed-in fan
   *  reached from inside the app has history worth stepping back into). */
  back?: boolean;
}

export default function TopNav({
  role,
  artistStatus,
  userId,
  unreadCount = 0,
  isGuest = false,
  isPro = false,
  back = false,
}: TopNavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useT();
  const liveUnread = useLiveUnreadCount(userId, unreadCount);

  // The bar search drives Explore's results live: as you type it updates the
  // Explore query, and Explore re-syncs its filter from ?q (adjust-state-during-
  // render, see ExploreClient). While already on Explore the update is
  // *shallow* via the History API (the #102 trick useUrlModal uses) so the
  // server component doesn't re-run and scroll doesn't jump; from any other
  // page we navigate to Explore once, then subsequent keystrokes go shallow.
  const [search, setSearch] = useState("");

  // #211a: a guest clicking a gated row opens the sign-in modal in place (set
  // to the row they wanted) instead of being thrown to the full /signin screen.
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

  // Approved artists get the create-a-gig action as a pill - the same full gate
  // the feed "+" uses (artist-capable AND approved); the add-show page still
  // guards the payout requirement (#85) on top. A promoter or venue gets the
  // same pill into their own panel's form (the profile screen already sends
  // them there). The profile's own Add Show / Scan buttons hide from md, so
  // this pill is the one way in on a desktop.
  const addShowHref = canActAsArtist({ role, artistStatus })
    ? "/profile/add-show"
    : isPro
      ? "/pro/events/new"
      : null;

  // The destinations. Tonight (/conciertos-hoy) is a public page, but it wears
  // this same bar, so from in here it reads as one more tab.
  const primary: NavItem[] = [
    { href: "/feed", label: t("nav.feed"), icon: FeedIcon },
    { href: "/explore", label: t("nav.explore"), icon: ExploreIcon },
    { href: "/conciertos-hoy", label: t("nav.tonight"), icon: TonightIcon },
    { href: "/saved", label: t("nav.tickets"), icon: TicketIcon },
    ...(!isGuest
      ? [
          { href: "/recuerdos", label: t("nav.recuerdos"), icon: RecuerdosIcon },
          // With the Add Show pill in the bar there isn't room for both at a
          // small laptop's width, so Friends is on the profile, as on a phone.
          ...(addShowHref ? [] : [{ href: "/friends", label: t("nav.friends"), icon: FriendsIcon }]),
        ]
      : []),
    // The organiser pitch: for a stranger only. A signed-in person has made
    // their choice.
    ...(isGuest ? [{ href: "/for-artists", label: t("publicShell.forArtists"), icon: NoteIcon }] : []),
  ];

  // Staff and pro shortcuts, gated server-side regardless (requireAdmin /
  // requirePro) - these are conveniences, not the control. They sit on the
  // right as shield icons rather than in the tab row, where two more words
  // wrapped the bar at lg (#feedback). English on purpose: the admin panel is
  // English-only by design, and so is the pro panel's name.
  const staff: NavItem[] = [];
  if (role === "admin") staff.push({ href: "/admin", label: "Admin panel", icon: ShieldIcon });
  if (role === "analyst") staff.push({ href: "/exports", label: "Exports", icon: ShieldIcon });
  if (isPro) staff.push({ href: "/pro", label: "Pro panel", icon: ShieldIcon });

  function gatedClick(href: string) {
    return (e: React.MouseEvent) => {
      if (isGuest && GUEST_GATED.has(href)) {
        e.preventDefault();
        setSignInNext(href);
      }
    };
  }

  const iconButton = (active: boolean) =>
    `relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${
      active ? "bg-surface text-primary-bright" : "text-muted hover:bg-surface hover:text-foreground"
    }`;

  return (
    <>
      <header className="sticky top-0 z-20 hidden shrink-0 border-b border-muted/15 bg-background/90 backdrop-blur md:block">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-2 px-5 lg:px-8">
          {back && <BackButton className="mr-1 shrink-0" />}
          <Link href={isGuest ? "/" : "/feed"} aria-label="MadGigz" className="shrink-0">
            <Wordmark width={280} className="w-32 lg:w-36" />
          </Link>

          <nav className="ml-2 flex shrink-0 items-center gap-1 lg:ml-4" aria-label={t("publicShell.discover")}>
            {primary.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={gatedClick(item.href)}
                  title={item.label}
                  aria-label={item.label}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center justify-center whitespace-nowrap rounded-full font-heading text-sm transition-colors lg:px-3 lg:py-2 ${
                    active ? "bg-surface text-primary-bright" : "text-muted hover:bg-surface hover:text-foreground"
                  } h-10 w-10 lg:h-auto lg:w-auto`}
                >
                  <span className="lg:hidden">{item.icon(active)}</span>
                  <span className="hidden lg:inline">{item.label}</span>
                </Link>
              );
            })}
            {addShowHref && (
              <Link
                href={addShowHref}
                title={t("profile.addShow")}
                aria-label={t("profile.addShow")}
                className="ml-1 flex h-10 w-10 items-center justify-center whitespace-nowrap rounded-full bg-primary text-foreground transition-colors hover:bg-primary-dark lg:h-auto lg:w-auto lg:gap-1.5 lg:px-3 lg:py-2 lg:font-heading lg:text-sm"
              >
                {PlusIcon(false)}
                <span className="hidden lg:inline">{t("profile.addShow")}</span>
              </Link>
            )}
          </nav>

          <div className="ml-auto flex min-w-0 items-center gap-1 lg:ml-0 lg:flex-1">
            {/* The search is the one part of the bar that gives way: it takes
                what is left, up to its full width, so a long label next to it
                (Iniciar sesión, Añadir concierto) is never the thing squeezed
                onto two lines. */}
            <form onSubmit={submitSearch} className="ml-auto mr-2 hidden min-w-0 max-w-64 flex-1 lg:block">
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
                  className="w-full rounded-full border border-muted/20 bg-surface py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
                />
              </div>
            </form>

            {isGuest ? (
              <>
                <LanguageToggle className="hidden shrink-0 md:flex" />
                <button
                  type="button"
                  onClick={() => setSignInNext(pathname)}
                  className="ml-2 shrink-0 whitespace-nowrap rounded-full border border-muted/40 px-4 py-2 font-heading text-sm text-foreground transition-colors hover:border-foreground"
                >
                  {t("common.signIn")}
                </button>
              </>
            ) : (
              <>
                {staff.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    title={item.label}
                    aria-label={item.label}
                    className={iconButton(pathname.startsWith(item.href))}
                  >
                    {item.icon(pathname.startsWith(item.href))}
                  </Link>
                ))}
                {/* "From MadGigz" announcements: an action, not a destination
                    (the href carries a query the pathname never has, so it is
                    never active). FeedClient reads ?panel= and drops the panel
                    under this bar. md only: from lg the feed has its own
                    Announcements pill under Preferences, at the left edge. */}
                <Link
                  href="/feed?panel=announcements"
                  title={t("feed.announcements")}
                  aria-label={t("feed.announcements")}
                  className={`${iconButton(false)} lg:hidden`}
                >
                  {MegaphoneIcon(false)}
                </Link>
                <Link
                  href="/notifications"
                  title={t("notifications.title")}
                  aria-label={t("notifications.title")}
                  className={iconButton(pathname === "/notifications")}
                >
                  {BellIcon(pathname === "/notifications")}
                  {liveUnread > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-heading text-foreground ring-2 ring-background">
                      {liveUnread > 99 ? "99+" : liveUnread}
                    </span>
                  )}
                </Link>
                <Link
                  href="/profile"
                  title={t("nav.profile")}
                  aria-label={t("nav.profile")}
                  className={iconButton(pathname === "/profile")}
                >
                  {isArtistRole(role) ? NoteIcon(pathname === "/profile") : PersonIcon(pathname === "/profile")}
                </Link>
                {/* Opens the same ?settings=1 sheet (useUrlModal) ProfileClient
                    renders, so from any page this lands on the profile with
                    Settings open. Never active, like Announcements. */}
                <Link
                  href="/profile?settings=1"
                  title={t("settings.title")}
                  aria-label={t("settings.title")}
                  className={iconButton(false)}
                >
                  {GearIcon(false)}
                </Link>
              </>
            )}
          </div>
        </div>
      </header>
      {signInNext !== null && <SignInModal next={signInNext} onClose={() => setSignInNext(null)} />}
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
