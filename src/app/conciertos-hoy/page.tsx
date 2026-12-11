import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fetchEvents } from "@/lib/supabase/queries";
import { CURRENT_CITY } from "@/lib/city";
import { dateLocale, todayInMadrid } from "@/lib/dates";
import { eventPath } from "@/lib/event-url";
import { jsonLdScript } from "@/lib/event-jsonld";
import { clockTime, formatPrice } from "@/lib/event-seo";
import { getServerT } from "@/lib/i18n/server";
import type { Locale } from "@/lib/i18n/config";
import { absoluteUrl } from "@/lib/site";
import type { EventItem } from "@/lib/types";
import PublicShell from "@/components/public/PublicShell";
import PublicEventTile from "@/components/public/PublicEventTile";
import { BrandTitle } from "@/components/ui/BrandTitle";

// The page for the search nobody was finding us with: "conciertos Madrid hoy",
// "live music Madrid tonight" (#239, from Alex's traffic plan). Explore answers
// it too, but Explore is an app screen - cards, filters, a feed - and a search
// engine or an AI answer engine wants a page that literally says what's on
// tonight, as text, with a date on it saying when it was last true.
//
// So: plain text, every show tonight then the rest of the week, each line
// linking to the show's own page (where the MusicEvent markup lives). Public,
// guest-readable, outside the (app) group - no session, no bottom nav - and in
// the sitemap. It renders per request so the date in the heading is the date
// it is in Madrid right now, not the date of the last build.
//
// From lg it is the Resident Advisor shape (#242): the dated list on the left,
// wide enough for a thumbnail per row, and a sticky rail on the right with the
// first show of the night as a poster and the way into the app. The text the
// crawler reads is the same at every width.

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await getServerT();
  return {
    title: t("seo.todayTitle", { date: headingDate(todayInMadrid(), locale) }),
    description: t("seo.todayDescription"),
    alternates: { canonical: absoluteUrl("/conciertos-hoy") },
  };
}

// The page is dated by Madrid's calendar, so "today" rolls over at Madrid
// midnight - which is still yesterday in UTC for the first hour or two.
function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// "lunes, 24 de noviembre de 2026" / "Monday 24 November 2026" - the full form,
// because this page's whole claim is "this is what's on, on this date".
function headingDate(isoDate: string, locale: Locale): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(dateLocale(locale), {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

// "mar 25 nov" for the per-day headers in the week list.
function dayLabel(isoDate: string, locale: Locale): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(dateLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export default async function TodayPage() {
  const supabase = await createClient();
  const [{ t, locale }, events] = await Promise.all([
    getServerT(),
    // The same query Explore makes for a guest: active, upcoming, this city.
    // Cancelled shows are dropped here - a cancelled gig is not "what's on".
    fetchEvents(supabase, { activeOnly: true, city: CURRENT_CITY, upcomingOnly: true }),
  ]);

  const today = todayInMadrid();
  const weekEnd = addDays(today, 7);
  const live = events.filter((e) => !e.cancelled);
  const tonight = live.filter((e) => e.date === today);
  const week = live.filter((e) => e.date > today && e.date <= weekEnd);

  // Group the week by day so the list reads as a diary, not a jumble.
  const byDay = new Map<string, EventItem[]>();
  for (const e of week) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);

  // The rail's poster: tonight's first show, else the first of the week - the
  // one a visitor is most likely to go to.
  const pick = tonight[0] ?? week[0] ?? null;

  // A schema.org ItemList of tonight's shows, each pointing at the page that
  // carries the full MusicEvent block. Tells a crawler this is a list page and
  // which pages it lists, without duplicating the event markup here.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: t("seo.todayTitle", { date: headingDate(today, locale) }),
    itemListElement: [...tonight, ...week].map((e, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: e.title,
      url: absoluteUrl(eventPath(e)),
    })),
  };

  return (
    <PublicShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />

      <div className="mx-auto w-full max-w-md px-5 pb-6 pt-6 lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)] lg:gap-16 lg:px-8 lg:pt-12">
        <main className="min-w-0">
          <h1 className="font-display text-3xl leading-tight text-foreground lg:text-5xl">
            <BrandTitle text={t("today.heading")} />
          </h1>
          {/* The "this is current" line: an answer engine quoting the page
              needs a date it can trust, so it is plain text, not a tooltip. */}
          <p className="mt-2 text-sm text-muted">{t("today.updated", { date: headingDate(today, locale) })}</p>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-foreground/80 lg:text-base">{t("today.intro")}</p>

          <section className="mt-8">
            <h2 className="font-heading text-lg text-foreground lg:text-xl">
              {t("today.tonight", { date: headingDate(today, locale) })}
            </h2>
            {tonight.length === 0 ? (
              <p className="mt-3 text-sm text-muted">{t("today.nothingTonight")}</p>
            ) : (
              <ShowList events={tonight} locale={locale} t={t} />
            )}
          </section>

          <section className="mt-10">
            <h2 className="font-heading text-lg text-foreground lg:text-xl">{t("today.thisWeek")}</h2>
            {week.length === 0 ? (
              <p className="mt-3 text-sm text-muted">{t("today.nothingThisWeek")}</p>
            ) : (
              [...byDay.entries()].map(([date, shows]) => (
                <div key={date} className="mt-5">
                  <h3 className="font-heading text-sm uppercase tracking-wide text-muted">
                    {dayLabel(date, locale)}
                  </h3>
                  <ShowList events={shows} locale={locale} t={t} />
                </div>
              ))
            )}
          </section>

          <p className="mt-12 text-center text-sm lg:text-left">
            <Link href="/explore" className="font-heading text-accent underline underline-offset-2">
              {t("today.browseAll")}
            </Link>
          </p>
        </main>

        {pick && (
          <aside className="hidden lg:sticky lg:top-24 lg:block lg:self-start">
            <PublicEventTile event={pick} locale={locale} freeLabel={t("today.free")} priority />
            <Link
              href="/explore"
              className="mt-6 block rounded-2xl bg-primary px-6 py-4 text-center font-heading text-base text-foreground transition-colors hover:bg-primary-dark"
            >
              {t("today.browseAll")}
            </Link>
          </aside>
        )}
      </div>
    </PublicShell>
  );
}

// One row per show, in reading order: thumbnail, time, who, where, price.
// Everything a "what's on tonight" answer needs is in the text of the row
// itself; the link is the whole row so it works as a list on a phone.
function ShowList({
  events,
  locale,
  t,
}: {
  events: EventItem[];
  locale: Locale;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  return (
    <ul className="mt-3 flex flex-col divide-y divide-foreground/10">
      {events.map((e) => (
        <li key={e.id}>
          <Link href={eventPath(e)} className="group flex items-center gap-4 py-3">
            <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-surface lg:h-[4.5rem] lg:w-[4.5rem]">
              {e.image ? (
                <Image src={e.image} alt="" fill sizes="72px" className="object-cover" />
              ) : (
                <span aria-hidden="true" className="absolute inset-0" style={{ backgroundColor: e.accentColor }} />
              )}
            </span>
            <span className="w-12 shrink-0 font-heading text-sm text-accent">{clockTime(e.time)}</span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-heading text-base text-foreground group-hover:underline">{e.title}</span>
              <span className="text-sm text-muted">
                {e.venue}
                {e.venueAddress ? ` · ${e.venueAddress}` : ""}
              </span>
            </span>
            <span className="shrink-0 text-sm text-foreground/80">
              {e.price > 0 ? t("today.from", { price: formatPrice(e.price, locale) }) : t("today.free")}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
