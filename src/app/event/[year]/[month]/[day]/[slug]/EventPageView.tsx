import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import Image from "next/image";
import Link from "next/link";
import {
  fetchEventGenreNames,
  fetchEvents,
  fetchIsManuallyAttended,
  fetchPublicOrganiser,
  fetchTaggedArtistProfiles,
} from "@/lib/supabase/queries";
import { buildLineupLinks, normName } from "@/lib/lineup-links";
import { absoluteUrl, mapsUrl } from "@/lib/site";
import { eventPath } from "@/lib/event-url";
import { eventJsonLd, jsonLdScript } from "@/lib/event-jsonld";
import { eventSeoDescription, eventSeoTitle } from "@/lib/event-seo";
import { CURRENT_CITY } from "@/lib/city";
import type { EventItem } from "@/lib/types";
import PublicEventActions from "./PublicEventActions";
import AttendedToggle from "./AttendedToggle";
import FanPhotosSection from "@/components/fan-photos/FanPhotosSection";
import MyNightPhotos from "@/components/fan-photos/MyNightPhotos";
import { fetchFanPhotosForEvent } from "@/lib/fan-photos";
import ClampText from "@/components/ui/ClampText";
import PublicShell from "@/components/public/PublicShell";
import BackButton from "@/components/ui/BackButton";
import PublicEventTile from "@/components/public/PublicEventTile";
import { getServerT } from "@/lib/i18n/server";
import { dateLocale } from "@/lib/dates";
import { BrandTitle } from "@/components/ui/BrandTitle";

// The public event page's body and link-preview metadata, given a show that
// the route has already resolved. Lives beside page.tsx rather than in it
// because a page file may only export the handful of names Next knows about,
// and this is shared with the legacy /e/<id> route (#236), which serves the
// same page until addendum_073 gives the show a slug.

function formatDate(iso: string, dl: string) {
  return new Date(iso).toLocaleDateString(dl, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * The link-preview metadata for a show, or the not-found title for a missing
 * or hidden one. Shared with the legacy /e/<id> route, which serves the page
 * itself until addendum_073 gives the show a slug (#236).
 */
export async function eventMetadata(
  event: EventItem | null,
  supabase: SupabaseClient
): Promise<Metadata> {
  if (!event || !event.active) {
    const { t } = await getServerT();
    return { title: t("eventPage.notFoundTitle") };
  }

  const [{ t, locale }, genres] = await Promise.all([
    getServerT(),
    fetchEventGenreNames(supabase, event.id),
  ]);
  // Two audiences, two sets of words (#239). The share preview is the part that
  // makes a link worth sending: pasted into WhatsApp or iMessage, what sells
  // the gig is the poster and the line underneath it - a bare URL converts
  // nothing. OG title = the concert itself; the line under it leads with the
  // call to action, then the where/when (#feedback). The document title and
  // meta description are what Google shows instead, and there the words people
  // search for come first: act, venue, city, date, price.
  const title = event.title;
  const description = `${t("eventPage.shareBuy")} · ${event.venue} · ${formatDate(event.date, dateLocale(locale))}`;
  const seo = { event, genres, locale, t };
  const url = absoluteUrl(eventPath(event));

  return {
    title: eventSeoTitle(seo),
    description: eventSeoDescription(seo),
    alternates: { canonical: url },
    // og:image / twitter:image come from the generated card in
    // opengraph-image.tsx + twitter-image.tsx (#172) - don't also set images
    // here or the page emits two of each.
    openGraph: {
      type: "website",
      title,
      description,
      url,
      siteName: "MadGigz",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

/**
 * The page itself, given a resolved, active show. Shared with the legacy
 * /e/<id> route (#236) so a link shared before the slug existed renders the
 * same page instead of a 404 while the SQL is still to be run.
 *
 * Layout (#242): a single column on a phone, as before; from lg a two-column
 * page in the public shell - the poster sticks on the left while the facts,
 * the price box and the ticket button sit on the right, above the fold. That
 * is the DICE/RA shape, and the point of it is that someone arriving from a
 * search result on a laptop sees the price and the button without scrolling
 * past a 600px poster first.
 *
 * One exception to that shape: a fan on a past show they attended gets "your
 * night" - their own photos and the add tile - as its own piece of the page,
 * first on a phone and under the price box from lg (see `myNight` below).
 * Nobody else's page changes.
 *
 * `inApp` is the (app) shell's intercepting route rendering this same page
 * over Explore or the feed on a desktop (#242 round 2): no PublicShell (the
 * app already drew the bar), a back chip in its place, and the "more gigs"
 * tiles keep the ?layout=page marker so the next show opens the same way.
 */
export async function EventPageView({
  event,
  supabase,
  inApp = false,
}: {
  event: EventItem;
  supabase: SupabaseClient;
  inApp?: boolean;
}) {

  const [genres, { data: auth }, tagged, upcoming] = await Promise.all([
    fetchEventGenreNames(supabase, event.id),
    supabase.auth.getUser(),
    fetchTaggedArtistProfiles(supabase, event.id),
    // The "more gigs" grid at the foot of the page: the same query Explore
    // makes for a guest. Public and cached by the query layer, so this is the
    // one request Explore would have made anyway.
    fetchEvents(supabase, { activeOnly: true, city: CURRENT_CITY, upcomingOnly: true }),
  ]);
  const signedIn = Boolean(auth.user);
  const { t, locale } = await getServerT();

  // #116 manual attendance: a signed-in fan can mark a PAST show "I was there".
  const isPast = event.date < new Date().toISOString().slice(0, 10);
  const attendedThis =
    signedIn && isPast && auth.user
      ? await fetchIsManuallyAttended(supabase, auth.user.id, event.id)
      : false;

  // Fan photos (#195): everything this viewer may see on a past show (RLS
  // decides), plus whether they count as an attendee - a scanned-in ticket or
  // the manual mark - which is what gates adding their own.
  const [fanPhotos, scannedIn] = isPast
    ? await Promise.all([
        fetchFanPhotosForEvent(supabase, event.id),
        auth.user
          ? supabase
              .from("tickets")
              .select("id", { count: "exact", head: true })
              .eq("user_id", auth.user.id)
              .eq("event_id", event.id)
              .not("checked_in_at", "is", null)
              // attended_event() (addendum_067), which the insert policy asks,
              // ignores a hidden ticket; counting one here offered an add tile
              // whose every upload was then refused.
              .is("hidden_at", null)
              .then((r) => (r.count ?? 0) > 0)
          : Promise.resolve(false),
      ])
    : [[], false];
  const canAddPhotos = attendedThis || scannedIn;

  // "Your night": an attendee's own photos on a past show, in any status - the
  // artist's approval only gates the public surfaces. null for everyone else,
  // and then the page below is exactly the two-piece layout it always was.
  const me = auth.user;
  const myNight =
    me && isPast && canAddPhotos ? fanPhotos.filter((p) => p.userId === me.id) : null;
  // Only a fan has a Memories wall (/recuerdos sends everyone else to their
  // profile), so only a fan is told their photos go onto one. Unknown reads as
  // "no wall": a missing link is better than one that lands somewhere else.
  const hasWall =
    myNight && me
      ? await supabase
          .from("profiles")
          .select("role")
          .eq("id", me.id)
          .maybeSingle()
          .then((r) => r.data?.role === "fan")
      : false;

  // Line-up act name -> profile id, for the ones that are tagged MadGigz artists
  // (or the owner). Non-matching acts stay plain text.
  const lineupLinks = buildLineupLinks(tagged, { id: event.artistId, name: event.artist });

  // The promoter or venue presenting this night. They are not on the line-up -
  // they didn't play - so they need their own credit, and it is the only route
  // a fan has to their profile and the follow button on it.
  const organiser = await fetchPublicOrganiser(supabase, event.proAccountId);

  const soldOut = event.capacity - event.sold <= 0;

  // Eight other live shows, soonest first, for the grid under the page. A
  // cancelled night is not a recommendation.
  const more = upcoming.filter((e) => e.id !== event.id && !e.cancelled).slice(0, 8);

  // schema.org MusicEvent (#238): the same facts the page shows, in the form
  // Google's event rich results read. Performers are the line-up, linked to a
  // profile where the act is a tagged MadGigz artist; the organiser is the
  // promoter/venue when there is one, else the act whose show it is.
  const jsonLd = eventJsonLd({
    event,
    url: absoluteUrl(eventPath(event)),
    performers: event.lineup.map((act) => {
      const profileId = lineupLinks[normName(act)];
      return profileId ? { name: act, url: absoluteUrl(`/profile/${profileId}`) } : { name: act };
    }),
    organiser: organiser
      ? { name: organiser.name, url: absoluteUrl(`/profile/${organiser.id}`) }
      : event.artistId
        ? { name: event.artist, url: absoluteUrl(`/profile/${event.artistId}`) }
        : { name: event.artist },
    soldOut,
  });

  const sectionHeading = "mb-2 mt-8 font-heading text-sm uppercase tracking-wide text-muted";

  // The right-hand column, in two pieces so "your night" can sit between them
  // from lg. Title, facts, the price box and the attendance mark...
  const facts = (
    <>
      {event.cancelled && (
        <p className="mt-4 rounded-xl bg-primary/10 px-4 py-3 font-heading text-sm text-primary-bright lg:mt-0">
          {t("eventPage.cancelledNotice")}
        </p>
      )}

      <h1 className="font-display mt-5 text-3xl text-foreground lg:mt-0 lg:text-5xl lg:leading-[1.05]">
        {event.title}
      </h1>
      <p className="mt-1 text-base text-foreground/90 lg:mt-3 lg:text-lg">{event.artist}</p>
      <a
        href={mapsUrl(event.venue, event.venueAddress)}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-2 block text-sm text-accent lg:text-base"
      >
        {event.venue}
        {event.venueAddress ? ` · ${event.venueAddress}` : ` · ${event.city}`} &rarr;
      </a>
      <p className="text-sm text-muted lg:text-base">
        {formatDate(event.date, dateLocale(locale))} · {t("eventPage.doors")} {event.doors}
      </p>

      {genres.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {genres.map((genre) => (
            <span
              key={genre}
              className="rounded-full bg-surface px-3 py-1 text-xs font-heading uppercase tracking-wide text-muted"
            >
              {genre}
            </span>
          ))}
        </div>
      )}

      {/* The price box: price, the no-surprises line, the buttons - the
          block DICE puts under the title and the one thing a visitor from
          a search result needs above the fold. On a phone it is the same
          content with the box drawn around it. */}
      <div className="mt-6 rounded-2xl bg-surface p-5">
        <p className="font-display text-2xl text-foreground lg:text-3xl">
          {/* events.price is euros; pricing.ts's formatEuros takes cents, so
              it is the wrong tool here - it rendered a EUR14 gig as EUR0.14. */}
          {event.price === 0 ? t("eventPage.freeEntry") : `€${event.price.toFixed(2)}`}
        </p>
        {!event.cancelled && !isPast && event.ticketing?.mode !== "external" && (
          <p className="mt-1 text-xs text-muted">{t("eventPage.noFees")}</p>
        )}
        <PublicEventActions event={event} signedIn={signedIn} soldOut={soldOut} isPast={isPast} />
      </div>

      {signedIn && isPast && (
        <AttendedToggle eventId={event.id} initialAttended={attendedThis} myNightShown={myNight !== null} />
      )}
    </>
  );

  // ...and everything under them: the night's public photos, the description,
  // the line-up, the credit.
  const rest = (
    <>
      {isPast && (
        <FanPhotosSection
          eventId={event.id}
          photos={fanPhotos}
          userId={auth.user?.id ?? null}
          attended={canAddPhotos}
        />
      )}

      {event.description && (
        <>
          <h2 className={sectionHeading}>{t("eventPage.about")}</h2>
          <ClampText
            text={event.description}
            lines={4}
            className="text-sm leading-relaxed text-foreground/90 lg:text-base"
          />
        </>
      )}

      {event.lineup.length > 0 && (
        <>
          <h2 className={sectionHeading}>{t("eventPage.lineup")}</h2>
          <ol className="flex flex-col gap-1 text-sm text-foreground/90 lg:text-base">
            {event.lineup.map((act, index) => {
              const profileId = lineupLinks[normName(act)];
              return (
                <li key={act}>
                  {index + 1}.{" "}
                  {profileId ? (
                    <Link href={`/profile/${profileId}`} className="text-accent hover:underline">
                      {act}
                    </Link>
                  ) : (
                    act
                  )}
                  {index === 0 && (
                    <span className="ml-2 text-xs text-accent">{t("ticket.headliner")}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}

      {organiser && (
        <>
          <h2 className={sectionHeading}>{t("eventPage.presentedBy")}</h2>
          <Link href={`/profile/${organiser.id}`} className="text-sm text-accent hover:underline lg:text-base">
            {organiser.name}
          </Link>
        </>
      )}

      <p className="mt-8 text-xs text-muted">{event.ageRestriction}</p>
    </>
  );

  const body = (
    <>
      {!inApp && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      )}
      {inApp && (
        <div className="mx-auto flex w-full max-w-6xl items-center px-5 pt-5 lg:px-8">
          <BackButton fallbackHref="/explore" />
        </div>
      )}

      {/* With "your night" the grid has four placed pieces instead of two
          flowed ones. In the DOM the photos come first, which on a phone (plain
          block flow, no grid) is where the fan lands; from lg every piece is
          placed by hand - poster down the left across all three rows, then
          facts / your night / the rest stacked on the right. No row gap (the
          pieces carry the same margins the single column had), and the last
          row is the flexible one so a poster taller than the right-hand side
          pads the bottom instead of prising the pieces apart. */}
      <div
        className={`mx-auto w-full max-w-md px-5 pb-6 pt-4 lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] ${
          myNight ? "lg:grid-rows-[auto_auto_1fr] lg:gap-x-12" : "lg:gap-12"
        } lg:px-8 ${inApp ? "lg:pt-6" : "lg:pt-10"}`}
      >
        {myNight && me && (
          <MyNightPhotos
            eventId={event.id}
            eventTitle={event.title}
            photos={myNight}
            userId={me.id}
            hasWall={hasWall}
            className="mb-6 min-w-0 lg:col-start-2 lg:row-start-2 lg:mb-0 lg:mt-8"
          />
        )}

        {/* The poster. Sticky from lg so it stays in view while the facts
            scroll beside it; self-start keeps the sticky box the poster's own
            height rather than stretching it to the taller column. In the app
            the scroll container starts right under the bar, so the offset is
            the page's own top padding rather than the bar's height. */}
        <div
          className={`lg:sticky lg:self-start ${inApp ? "lg:top-6" : "lg:top-24"}${
            myNight ? " lg:col-start-1 lg:row-span-3 lg:row-start-1" : ""
          }`}
        >
          <div className="relative aspect-[3/4] w-full overflow-hidden rounded-2xl bg-surface">
            <Image
              src={event.image}
              alt={event.title}
              fill
              sizes="(min-width: 1024px) 480px, (max-width: 448px) 100vw, 448px"
              className="object-contain"
              priority
            />
          </div>
        </div>

        <div className={myNight ? "min-w-0 lg:col-start-2 lg:row-start-1" : "min-w-0"}>
          {facts}
          {!myNight && rest}
        </div>

        {myNight && <div className="min-w-0 lg:col-start-2 lg:row-start-3">{rest}</div>}
      </div>

      {more.length > 0 && (
        <section className="mx-auto w-full max-w-md px-5 pt-8 lg:max-w-6xl lg:px-8 lg:pt-16">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl text-foreground lg:text-2xl">
              <BrandTitle text={t("eventPage.moreInMadrid")} />
            </h2>
            <Link href="/explore" className="font-heading text-sm text-accent hover:underline">
              {t("eventPage.seeAll")}
            </Link>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {more.map((e) => (
              <PublicEventTile
                key={e.id}
                event={e}
                locale={locale}
                freeLabel={t("today.free")}
                href={inApp ? `${eventPath(e)}?layout=page` : undefined}
              />
            ))}
          </div>
        </section>
      )}
    </>
  );

  if (inApp) return <div className="pb-12">{body}</div>;

  return (
    // Signed-in fans reach this from a notification, Explore or a reel, so they
    // get the back chip (#feedback). A logged-out stranger arriving on a shared
    // link has no in-app history - the wordmark home link is their affordance.
    <PublicShell back={signedIn}>{body}</PublicShell>
  );
}
