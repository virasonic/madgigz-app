import type { Metadata } from "next";
import { Wordmark } from "@/components/ui/Wordmark";
import { redirect } from "next/navigation";
import Link from "next/link";
import RoleCard from "@/components/ui/RoleCard";
import LanguageToggle from "@/components/ui/LanguageToggle";
import PublicShell from "@/components/public/PublicShell";
import PublicEventTile from "@/components/public/PublicEventTile";
import { absoluteUrl, safeNext, siteOrigin } from "@/lib/site";
import { getServerT } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { fetchEvents } from "@/lib/supabase/queries";
import { CURRENT_CITY } from "@/lib/city";
import { jsonLdScript } from "@/lib/event-jsonld";
import { siteJsonLd } from "@/lib/site-jsonld";
import { BrandTitle } from "@/components/ui/BrandTitle";

// The first screen for anyone without a session. It lived in the (onboarding)
// group until #242; it moved out so it could carry the public shell and a wide
// layout, which that group's 448px column can't - signup and sign-in stay in
// the group, this page draws its own phone column below md.

function HeartIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
      <path
        d="M12 20.5s-7.5-4.6-10-9.3C.5 8 2 4.5 5.5 4c2-.3 3.7.6 5 2.3C11.8 4.6 13.5 3.7 15.5 4c3.5.5 5 4 3.5 7.2-2.5 4.7-10 9.3-10 9.3Z"
        fill="currentColor"
      />
    </svg>
  );
}

function NoteIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
      <circle cx="8" cy="17" r="3" fill="currentColor" />
      <circle cx="16" cy="14" r="3" fill="currentColor" />
      <path
        d="M11 17V5l8-2v10"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// generateMetadata rather than a static export, because the language this page
// renders in is decided per request (cookie, then Accept-Language) - a static
// English title over Spanish body copy is the mismatch Google penalises. A
// crawler sends no cookie, so it gets Spanish, and so does this.
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerT();
  return {
    title: t("seo.homeTitle"),
    description: t("seo.homeDescription"),
    // The ?next= round-trip from a shared event link would otherwise put a
    // dozen distinct URLs in the index, all rendering this same screen.
    alternates: { canonical: absoluteUrl("/") },
  };
}

export default async function LandingPage({ searchParams }: PageProps<"/">) {
  // Carried through from a shared event link: someone arrived at /e/<id>, had
  // no account, and picked "Create a MadGigz account". Every onward link here
  // has to relay it or the gig they were sent is lost at the first hop.
  const next = safeNext(((await searchParams).next as string) ?? null);
  const withNext = (path: string) =>
    next ? `${path}${path.includes("?") ? "&" : "?"}next=${encodeURIComponent(next)}` : path;

  // Already signed in? The sign-in/role-select screen is the wrong place to
  // land - send them on. This is the real fix for #128: the native app's
  // WKWebView always cold-launches at the root (its server.url), unlike the web
  // PWA which starts at /feed, so without this a perfectly valid session showed
  // the sign-in page on every launch and read as "logged out". The (app) layout
  // takes it from here - it bounces a not-really-authed user back to "/" and an
  // unfinished signup to /signup/complete-profile.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    redirect(next ?? "/feed");
  }

  const [{ t, locale }, events] = await Promise.all([
    getServerT(),
    // What's on, for the row under the role picker (#242): a stranger who
    // lands here from a search or an ad sees real shows before being asked to
    // choose a role. The same guest query Explore and /conciertos-hoy make.
    fetchEvents(supabase, { activeOnly: true, city: CURRENT_CITY, upcomingOnly: true }),
  ]);

  // The next six upcoming shows, whatever the day: one full row at lg. It
  // used to switch to "Tonight" when three or more fell on the day, which left
  // three tiles and three holes in a six-wide grid (Vir, 5 Dec 2026). The
  // tonight-only list is one click away in the bar.
  const row = events.filter((e) => !e.cancelled).slice(0, 6);

  // Who we are, for Google (#239): one Organization with the logo and the
  // Instagram account as sameAs, plus the WebSite. The event pages carry their
  // own MusicEvent blocks; this is the brand-level one, and the home page is
  // the one URL every crawler reaches.
  const jsonLd = siteJsonLd({
    origin: siteOrigin(),
    description: t("seo.homeDescription"),
    language: locale,
  });

  // Below md this is the app's first screen, not a web page: no bar, no shows
  // row, no footer, and nothing to scroll - the picker fills the viewport the
  // way it did before #242, which is what the native shell shows a logged-out
  // person (Vir, 5 Dec 2026). The public chrome and the row start at md.
  return (
    <PublicShell phoneChrome={false}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />

      <section className="pt-safe-page mx-auto flex w-full max-w-md flex-1 flex-col px-6 md:flex-none md:pt-4 lg:max-w-6xl lg:px-8 lg:pt-16">
        {/* First-screen language switch (#176): a user who opened the app in the
            wrong language can fix it before signing up. Writes the same locale
            cookie the in-app Settings toggle uses, so the choice sticks. From
            md the shell's own toggle in the top bar takes over. */}
        <div className="flex justify-end md:hidden">
          <LanguageToggle />
        </div>

        {/* On a phone the picker takes the whole screen and centres in it.
            From md it is a hero of its own height with the row below. */}
        <div className="flex flex-1 flex-col justify-center pb-10 md:flex-none md:pb-0">
          <div className="flex flex-col items-center text-center">
            <Wordmark width={320} className="w-64 lg:w-80" />
            <p className="mt-3 font-heading text-sm uppercase tracking-[0.2em] text-muted">
              {t("landing.tagline")}
            </p>
          </div>

          <div className="mt-10 flex flex-col gap-4 lg:mx-auto lg:w-full lg:max-w-3xl lg:flex-row">
            <div className="min-w-0 lg:flex-1">
              <RoleCard
                role="fan"
                href={withNext("/signup?role=fan")}
                icon={<span className="text-foreground"><HeartIcon /></span>}
                title={t("landing.fanTitle")}
                description={t("landing.fanDescription")}
              />
            </div>
            <div className="min-w-0 lg:flex-1">
              <RoleCard
                role="artist"
                href={withNext("/signup?role=artist")}
                icon={<span className="text-accent"><NoteIcon /></span>}
                title={t("landing.artistTitle")}
                description={t("landing.artistDescription")}
                badge={t("landing.artistBadge")}
              />
            </div>
          </div>

          <p className="mt-8 text-center text-sm text-muted">
            {t("landing.haveAccount")}{" "}
            <Link href={withNext("/signin")} className="font-heading text-foreground">
              {t("common.signIn")}
            </Link>
          </p>

          {/* Let a curious fan into the app without an account first - they can
              scroll the feed and the shows, and get prompted to sign up the moment
              they try to save, follow or buy (useGuestGate). Lowers the "instant
              login wall" that puts fans off. Not carried through `next`: this is the
              "look around" path, not a return-to-a-specific-link one. Phones only:
              from md the bar has Feed and Explore and the row has See all. */}
          <p className="mt-6 text-center text-sm md:hidden">
            <Link href="/feed" className="font-heading text-accent">
              {t("landing.browse")}
            </Link>
          </p>
          {/* The plain-text "what's on tonight" page (#239). Linked from here so a
              crawler finds it from the one URL it always has, and so a person who
              landed on the sign-in screen from a "conciertos Madrid hoy" search
              gets the answer without an account. Phones only, too: the bar's
              Tonight item is in the DOM at every width, so the crawler still has
              the link. */}
          <p className="mt-3 text-center text-sm md:hidden">
            <Link href="/conciertos-hoy" className="text-muted underline underline-offset-2">
              {t("landing.today")}
            </Link>
          </p>
        </div>
      </section>

      {row.length > 0 && (
        <section className="mx-auto hidden w-full max-w-md px-6 pt-12 md:block lg:max-w-6xl lg:px-8 lg:pt-20">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl text-foreground lg:text-2xl">
              <BrandTitle text={t("landing.upcomingHeading")} />
            </h2>
            <Link href="/explore" className="font-heading text-sm text-accent hover:underline">
              {t("landing.seeAll")}
            </Link>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {row.map((e) => (
              <PublicEventTile key={e.id} event={e} locale={locale} freeLabel={t("today.free")} />
            ))}
          </div>
        </section>
      )}
    </PublicShell>
  );
}
